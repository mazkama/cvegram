'use strict';
// Periodic NVD check -> send to every enabled recipient with its own filter.
const { fetchNewCves, bestMetric, passesFilter, formatMessage, nvdFmt, sleep } = require('./cve');
const { TelegramError, tgSend } = require('./telegram');

const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Send with per-chat throttle (~20 msg/min per group) + auto-fix for group -> supergroup migration. */
async function sendToChat(cfg, db, chat, text, lastSend, log) {
  const wait = 3000 - (Date.now() - (lastSend.get(chat.chat_id) || 0));
  if (wait > 0) await sleep(wait);
  try {
    await tgSend(cfg.tgToken, chat.chat_id, chat.thread_id, text, log);
  } catch (e) {
    const newId = e instanceof TelegramError && e.parameters.migrate_to_chat_id;
    if (!newId) throw e;
    log.info(`Chat ${chat.chat_id} pindah ke ${newId}, update otomatis`);
    db.setChatId(chat.id, newId);
    chat.chat_id = String(newId);
    await tgSend(cfg.tgToken, chat.chat_id, chat.thread_id, text, log);
  }
  lastSend.set(chat.chat_id, Date.now());
}

async function pollOnce(cfg, db, log, { dryRun = false } = {}) {
  if (!dryRun && !cfg.tgToken) throw new TelegramError(0, 'TELEGRAM_BOT_TOKEN belum di-set di .env');
  const now = new Date();
  const last = db.metaGet('last_check');
  let start = last
    ? new Date(new Date(last).getTime() - cfg.overlapMinutes * 60e3)
    : new Date(now.getTime() - cfg.initialLookbackHours * 3600e3);
  const maxStart = new Date(now.getTime() - 119 * 86400e3); // NVD max range = 120 days
  if (start < maxStart) start = maxStart;

  log.info(`Cek CVE terbit ${nvdFmt(start)} -> ${nvdFmt(now)}`);
  const cves = await fetchNewCves(cfg, start, now, log);
  const seen = db.seenFilter(cves.map((c) => c.id));
  const fresh = cves.filter((c) => !seen.has(c.id)).sort((a, b) => String(a.published).localeCompare(String(b.published)));
  const chats = db.listChats(true);

  if (dryRun) {
    const targets = chats.length ? chats : [{ name: '(filter default .env)', chat_id: '-', min_cvss: cfg.defaultMinCvss,
      include_unscored: cfg.defaultIncludeUnscored ? 1 : 0, keywords: cfg.defaultKeywords }];
    for (const ch of targets) {
      const m = fresh.filter((c) => passesFilter(ch, c));
      console.log(`=== ${ch.name} [${ch.chat_id}] -> ${m.length} CVE`);
      m.forEach((c) => console.log(formatMessage(c) + '\n' + '-'.repeat(60)));
    }
    return { fetched: cves.length, new: fresh.length, sent: 0, chats: chats.length };
  }

  const queues = chats.map((ch) => {
    const m = fresh.filter((c) => passesFilter(ch, c));
    const skipped = Math.max(0, m.length - cfg.maxPerRun);
    return { chat: ch, items: m.slice(skipped), skipped, sent: 0, dead: false };
  });

  const lastSend = new Map();
  const hist = [];
  let sent = 0;
  const longest = Math.max(0, ...queues.map((q) => q.items.length));
  for (let i = 0; i < longest; i++) { // round-robin: every recipient gets its messages promptly
    for (const q of queues) {
      if (q.dead || i >= q.items.length) continue;
      const c = q.items[i];
      try {
        await sendToChat(cfg, db, q.chat, formatMessage(c), lastSend, log);
      } catch (e) {
        q.dead = true;
        log.error(`Kirim ke ${q.chat.name} (${q.chat.chat_id}) gagal: ${e.message}`);
        db.chatError(q.chat.id, e.message);
        continue;
      }
      q.sent++; sent++;
      const { score, severity } = bestMetric(c);
      hist.push({ ts: iso(new Date()), cve_id: c.id, score, severity, chat_ref: q.chat.id, chat_name: q.chat.name });
    }
  }

  for (const q of queues) {
    if (q.skipped && !q.dead) {
      await sendToChat(cfg, db, q.chat, `ℹ️ ${q.skipped} CVE lain yang cocok dilewati putaran ini `
        + `(MAX_MESSAGES_PER_RUN=${cfg.maxPerRun}).`, lastSend, log).catch(() => {});
    }
    if (q.sent) db.chatSent(q.chat.id, q.sent);
  }

  if (hist.length) db.historyAdd(hist);
  db.seenAdd(fresh.map((c) => c.id));
  db.metaSet('last_check', iso(now));
  const res = { fetched: cves.length, new: fresh.length, sent, chats: chats.length };
  log.info(`Selesai: ${JSON.stringify(res)}`);
  return res;
}

class Poller {
  constructor(cfg, db, log) {
    Object.assign(this, { cfg, db, log, timer: null, stopped: false });
    this.status = { running: false, last_run: null, last_result: null, last_error: null, next_run: null };
  }

  async runOnce() {
    if (this.status.running) return;
    this.status.running = true;
    try {
      this.status.last_result = await pollOnce(this.cfg, this.db, this.log);
      this.status.last_error = null;
    } catch (e) {
      this.log.error(`Poll gagal: ${e.message}`);
      this.status.last_error = e.message;
    } finally {
      this.status.running = false;
      this.status.last_run = iso(new Date());
    }
  }

  async loop() {
    clearTimeout(this.timer);
    await this.runOnce();
    if (this.stopped) return;
    this.status.next_run = iso(new Date(Date.now() + this.cfg.pollInterval * 1000));
    this.timer = setTimeout(() => this.loop(), this.cfg.pollInterval * 1000);
  }

  /** Re-plan the next run after the interval changed (keeps the last run as anchor). */
  reschedule() {
    if (this.status.running || this.stopped) return;
    clearTimeout(this.timer);
    const last = this.status.last_run ? Date.parse(this.status.last_run) : Date.now();
    const wait = Math.max(0, last + this.cfg.pollInterval * 1000 - Date.now());
    this.status.next_run = iso(new Date(Date.now() + wait));
    this.timer = setTimeout(() => this.loop(), wait);
  }

  start() { this.loop(); }
  trigger() { if (!this.status.running) this.loop(); }
  stop() { this.stopped = true; clearTimeout(this.timer); }
}

module.exports = { pollOnce, Poller };
