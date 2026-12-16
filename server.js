#!/usr/bin/env node
'use strict';
/*
 * CVE -> Telegram bot + web admin.  Node 22.5+ (built-in sqlite & fetch), zero npm deps.
 *
 *   node server.js                  # poller + web admin
 *   node server.js --no-web         # poller only
 *   node server.js --once           # one check then exit (cron)
 *   node server.js --dry-run        # print what would be sent, change nothing
 *   node server.js --hash-password  # generate ADMIN_PASSWORD_HASH
 *   node server.js --get-chat-id    # list chats the bot has seen
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const { openDb } = require('./lib/db');
const { pollOnce, Poller } = require('./lib/poller');
const { TelegramError, tgCall, tgSend, tgSeenChats } = require('./lib/telegram');
const { hashPassword, verifyPassword, safeEqual, Sessions, Throttle } = require('./lib/auth');
const { esc } = require('./lib/cve');
const settings = require('./lib/settings');

const args = new Set(process.argv.slice(2));
const envFile = process.env.ENV_FILE || path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile); // real env vars win

// ------------------------------------------------------------------ config --
const env = (k, d = '') => process.env[k] ?? d;
const truthy = (v) => ['1', 'true', 'yes', 'on'].includes(String(v).trim().toLowerCase());
const cfg = {
  appName: env('APP_NAME', 'CVEgram'),
  appTagline: env('APP_TAGLINE', 'Vulnerability Alert Station'),
  tgToken: env('TELEGRAM_BOT_TOKEN'),
  seedChatId: env('TELEGRAM_CHAT_ID'),
  seedThreadId: env('TELEGRAM_THREAD_ID'),
  nvdApiKey: env('NVD_API_KEY'),
  pollInterval: parseInt(env('POLL_INTERVAL', '1800'), 10),
  initialLookbackHours: parseFloat(env('INITIAL_LOOKBACK_HOURS', '2')),
  overlapMinutes: parseInt(env('OVERLAP_MINUTES', '30'), 10),
  defaultMinCvss: parseFloat(env('MIN_CVSS', '7')),
  defaultIncludeUnscored: truthy(env('INCLUDE_UNSCORED', 'false')),
  defaultKeywords: env('KEYWORDS'),
  maxPerRun: parseInt(env('MAX_MESSAGES_PER_RUN', '50'), 10),
  dbFile: path.resolve(__dirname, env('DB_FILE', 'data/cvegram.db')),
  bind: env('ADMIN_BIND', '127.0.0.1'),
  port: parseInt(env('ADMIN_PORT', '8088'), 10),
  adminPassword: env('ADMIN_PASSWORD'),
  adminPasswordHash: env('ADMIN_PASSWORD_HASH'),
  cookieSecure: truthy(env('ADMIN_COOKIE_SECURE', 'false')),
  sessionHours: parseFloat(env('ADMIN_SESSION_HOURS', '12')),
  trustProxy: truthy(env('ADMIN_TRUST_PROXY', 'false')),
};

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = {
  info: (m) => console.log(`${stamp()} INFO ${m}`),
  warn: (m) => console.warn(`${stamp()} WARN ${m}`),
  error: (m) => console.error(`${stamp()} ERROR ${m}`),
};

const KINDS = { supergroup: 'Group / Supergroup', group: 'Group (lama)', channel: 'Channel', private: 'Chat pribadi' };

const defaultChat = (o = {}) => ({
  chat_id: '', thread_id: '', name: '', kind: 'supergroup', enabled: 1,
  min_cvss: cfg.defaultMinCvss, include_unscored: cfg.defaultIncludeUnscored ? 1 : 0, keywords: cfg.defaultKeywords, ...o,
});

/** Validate a recipient from the form -> { data, errors }. */
function parseChat(b) {
  const errors = [];
  const chatId = String(b.chat_id ?? '').trim();
  if (!/^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(chatId)) {
    errors.push('Chat ID harus angka (mis. -1001234567890) atau @username channel.');
  }
  const threadId = String(b.thread_id ?? '').trim();
  if (threadId && !/^\d{1,12}$/.test(threadId)) errors.push('Topic ID harus angka atau dikosongkan.');
  let minCvss = Number(b.min_cvss ?? 0);
  if (!Number.isFinite(minCvss) || minCvss < 0 || minCvss > 10) { errors.push('Minimal CVSS harus angka 0 – 10.'); minCvss = 0; }
  const kind = KINDS[b.kind] ? b.kind : 'supergroup';
  const keywords = String(b.keywords ?? '').split(/[,\n]/).map((k) => k.trim()).filter(Boolean).join(', ').slice(0, 2000);
  return {
    errors,
    data: {
      chat_id: chatId, thread_id: threadId, name: String(b.name ?? '').trim().slice(0, 100) || chatId, kind,
      enabled: b.enabled ? 1 : 0, min_cvss: minCvss, include_unscored: b.include_unscored ? 1 : 0, keywords,
    },
  };
}

// --------------------------------------------------------------- CLI modes --
function askHidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(q); };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

async function cli() {
  if (args.has('--hash-password')) {
    const a = await askHidden('Password/PIN admin baru: ');
    const b = await askHidden('Ulangi: ');
    if (!a || a !== b) { console.error('Password kosong / tidak sama.'); process.exit(1); }
    console.log(`ADMIN_PASSWORD_HASH=${hashPassword(a)}`);
    return true;
  }
  if (args.has('--get-chat-id')) {
    const chats = await tgSeenChats(cfg.tgToken, log);
    if (!chats.length) console.log('Belum ada chat. Masukkan bot ke group, kirim pesan di sana (mis. /start@NamaBot), lalu ulangi.');
    chats.forEach((c) => console.log(`${c.chat_id.padStart(16)}  topic=${(c.thread_id || '-').padEnd(6)} ${c.kind.padEnd(11)} ${c.name}`));
    return true;
  }
  return false;
}

// -------------------------------------------------------------------- web --
const PUBLIC = path.join(__dirname, 'public');
const STATIC = {
  '/': ['index.html', true], '/index.html': ['index.html', true], '/guide': ['guide.html', true],
  '/settings': ['settings.html', true],
  '/login': ['login.html', false], '/login.html': ['login.html', false],
  '/favicon.svg': ['favicon.svg', false], '/favicon.ico': ['favicon.svg', false],
  '/app.js': ['app.js', false], '/settings.js': ['settings.js', false], '/login.js': ['login.js', false], '/app.css': ['app.css', false],
};
const TYPES = { '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const COOKIE = 'cvegram_sid';

function startWeb(db, poller, envCfg) {
  const sessions = new Sessions(cfg.sessionHours * 3600e3);
  const throttle = new Throttle();
  let botCache = { ts: 0, info: null, error: null };

  async function botInfo() {
    if (Date.now() - botCache.ts > 300e3) {
      try { botCache = { ts: Date.now(), info: await tgCall(cfg.tgToken, 'getMe', {}, log), error: null }; }
      catch (e) { botCache = { ts: Date.now(), info: null, error: e.message }; }
    }
    return botCache;
  }

  const baseHeaders = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
      + "connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  };
  const send = (res, code, body, headers = {}) => { res.writeHead(code, { ...baseHeaders, ...headers }); res.end(body); };
  const json = (res, code, obj, headers = {}) => send(res, code, JSON.stringify(obj), { 'content-type': 'application/json; charset=utf-8', ...headers });
  const cookie = (tok, maxAgeSec) => `${COOKIE}=${tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeSec)}`
    + (cfg.cookieSecure ? '; Secure' : '');
  const getToken = (req) => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return v.join('=');
    }
    return null;
  };
  const clientIp = (req) => {
    if (cfg.trustProxy) {
      if (req.headers['x-real-ip']) return String(req.headers['x-real-ip']);
      const xff = req.headers['x-forwarded-for'];
      if (xff) return String(xff).split(',').pop().trim();
    }
    return req.socket.remoteAddress;
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 64 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const sess = sessions.get(getToken(req));

    // static pages
    if (req.method === 'GET' && !p.startsWith('/api/') && p !== '/healthz') {
      const st = STATIC[p];
      if (!st) return send(res, 404, 'Not found', { 'content-type': 'text/plain' });
      if (st[1] && !sess) return send(res, 303, '', { location: '/login' });
      if ((p === '/login' || p === '/login.html') && sess) return send(res, 303, '', { location: '/' });
      const file = path.join(PUBLIC, st[0]);
      return send(res, 200, fs.readFileSync(file), { 'content-type': TYPES[path.extname(file)] });
    }

    // public: branding for the login page + health check
    if (p === '/api/brand' && req.method === 'GET') return json(res, 200, { name: cfg.appName, tagline: cfg.appTagline });
    if (p === '/healthz') return json(res, 200, { ok: true, poller_error: poller.status.last_error });

    // login
    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req);
      const left = throttle.blockedFor(ip);
      if (left) return json(res, 429, { error: `Terlalu banyak percobaan. Coba lagi ${Math.ceil(left / 60e3)} menit lagi.` });
      const body = await readBody(req);
      if (verifyPassword(cfg, body.password)) {
        throttle.ok(ip);
        log.info(`Admin login dari ${ip}`);
        return json(res, 200, { ok: true }, { 'set-cookie': cookie(sessions.create(), sessions.ttl / 1000) });
      }
      throttle.fail(ip);
      log.warn(`Login admin gagal dari ${ip}`);
      await new Promise((r) => setTimeout(r, 800));
      return json(res, 401, { error: 'Password / PIN salah.' });
    }

    if (!sess) return json(res, 401, { error: 'Belum login' });
    if (req.method !== 'GET' && !safeEqual(req.headers['x-csrf-token'], sess.csrf)) {
      return json(res, 403, { error: 'Sesi kedaluwarsa, muat ulang halaman.' });
    }

    if (p === '/api/logout' && req.method === 'POST') {
      sessions.drop(getToken(req));
      return json(res, 200, { ok: true }, { 'set-cookie': cookie('', 0) });
    }

    if (p === '/api/status' && req.method === 'GET') {
      const bot = await botInfo();
      return json(res, 200, {
        csrf: sess.csrf,
        brand: { name: cfg.appName, tagline: cfg.appTagline },
        bot: bot.info ? { username: bot.info.username, name: bot.info.first_name } : null,
        bot_error: bot.error,
        poller: poller.status,
        poll_interval_min: Math.round(cfg.pollInterval / 60),
        password_from_env_plain: !!cfg.adminPassword && !cfg.adminPasswordHash,
        nvd_api_key: !!cfg.nvdApiKey,
        defaults: defaultChat(),
        kinds: KINDS,
      });
    }

    // ---- settings panel
    if (p === '/api/settings' && req.method === 'GET') return json(res, 200, settings.view(db, cfg));

    if (p === '/api/settings' && req.method === 'PUT') {
      const body = await readBody(req);
      const errors = []; const ok = [];
      for (const [k, v] of Object.entries(body)) {
        if (!settings.FIELDS[k]) continue;
        if (v === null) { ok.push([k, null]); continue; }
        const [val, err] = settings.validate(k, v);
        if (err) errors.push(`${k}: ${err}`); else ok.push([k, val]);
      }
      if (errors.length) return json(res, 400, { error: errors.join(' ') });
      const tok = ok.find(([k, v]) => k === 'tg_token' && v);
      if (tok) {
        try { await tgCall(tok[1], 'getMe', {}, log); }
        catch (e) { return json(res, 400, { error: `Token ditolak Telegram: ${e.message}` }); }
      }
      for (const [k, v] of ok) settings.set(db, cfg, envCfg, k, v);
      const keys = ok.map(([k]) => k);
      if (keys.includes('tg_token')) botCache.ts = 0;
      if (keys.includes('poll_interval_min')) poller.reschedule();
      if (keys.includes('session_hours')) sessions.ttl = cfg.sessionHours * 3600e3;
      log.info(`Pengaturan diubah dari panel: ${keys.join(', ')}`);
      return json(res, 200, settings.view(db, cfg));
    }

    if (p === '/api/settings/test-token' && req.method === 'POST') {
      const body = await readBody(req);
      const token = String(body.token || '').trim() || cfg.tgToken;
      try {
        const me = await tgCall(token, 'getMe', {}, log);
        return json(res, 200, { ok: true, username: me.username, name: me.first_name, can_read_all_group_messages: me.can_read_all_group_messages });
      } catch (e) { return json(res, 400, { error: `Token tidak valid: ${e.message}` }); }
    }

    if (p === '/api/settings/password' && req.method === 'POST') {
      const body = await readBody(req);
      if (!verifyPassword(cfg, body.current)) return json(res, 400, { error: 'PIN / password lama salah.' });
      const next = String(body.next || '');
      if (next.length < 6) return json(res, 400, { error: 'PIN / password baru minimal 6 karakter.' });
      if (next !== body.confirm) return json(res, 400, { error: 'Konfirmasi tidak sama.' });
      settings.setPasswordHash(db, cfg, hashPassword(next));
      const mine = getToken(req);
      for (const k of [...sessions.map.keys()]) if (k !== mine) sessions.drop(k);
      log.info('PIN admin diganti dari panel');
      return json(res, 200, { ok: true });
    }

    if (p === '/api/chats' && req.method === 'GET') return json(res, 200, db.listChats());
    if (p === '/api/history' && req.method === 'GET') return json(res, 200, db.historyRecent(30));

    if (p === '/api/chats' && req.method === 'POST') {
      const { data, errors } = parseChat(await readBody(req));
      if (errors.length) return json(res, 400, { error: errors.join(' ') });
      try { const id = db.addChat(data); return json(res, 201, db.getChat(id)); }
      catch (e) { if (db.isUniqueError(e)) return json(res, 409, { error: 'Chat ID + topic ini sudah terdaftar.' }); throw e; }
    }

    if (p === '/api/detect' && req.method === 'GET') {
      try {
        const found = await tgSeenChats(cfg.tgToken, log);
        const existing = new Set(db.listChats().map((c) => `${c.chat_id}|${c.thread_id}`));
        return json(res, 200, found.map((c) => ({ ...c, registered: existing.has(`${c.chat_id}|${c.thread_id}`) })));
      } catch (e) {
        const hint = e.code === 409 ? ' Bot sedang memakai webhook. Hapus webhook dulu agar deteksi bisa jalan.' : '';
        return json(res, 502, { error: `Gagal membaca update dari Telegram: ${e.message}.${hint}` });
      }
    }

    if (p === '/api/poll' && req.method === 'POST') {
      if (poller.status.running) return json(res, 409, { error: 'Pengecekan sedang berjalan.' });
      poller.trigger();
      return json(res, 202, { ok: true });
    }

    const m = p.match(/^\/api\/chats\/(\d+)(?:\/(toggle|test))?$/);
    if (m) {
      const id = Number(m[1]);
      const chat = db.getChat(id);
      if (!chat) return json(res, 404, { error: 'Penerima tidak ditemukan.' });
      const action = m[2];

      if (!action && req.method === 'PUT') {
        const { data, errors } = parseChat(await readBody(req));
        if (errors.length) return json(res, 400, { error: errors.join(' ') });
        try { db.updateChat(id, data); return json(res, 200, db.getChat(id)); }
        catch (e) { if (db.isUniqueError(e)) return json(res, 409, { error: 'Chat ID + topic ini sudah dipakai penerima lain.' }); throw e; }
      }
      if (!action && req.method === 'DELETE') { db.deleteChat(id); return json(res, 200, { ok: true }); }
      if (action === 'toggle' && req.method === 'POST') { db.toggleChat(id); return json(res, 200, db.getChat(id)); }
      if (action === 'test' && req.method === 'POST') {
        const filt = `CVSS ≥ ${chat.min_cvss}` + (chat.keywords ? `, kata kunci: ${chat.keywords}` : '');
        const text = `✅ <b>Tes dari ${esc(cfg.appName)}</b>\nChat ini terdaftar sebagai penerima <b>${esc(chat.name)}</b>.\nFilter: ${esc(filt)}`;
        try {
          await tgSend(cfg.tgToken, chat.chat_id, chat.thread_id, text, log);
        } catch (e) {
          const newId = e instanceof TelegramError && e.parameters.migrate_to_chat_id;
          if (!newId) { db.chatError(id, e.message); return json(res, 502, { error: `Tes gagal: ${e.message}` }); }
          db.setChatId(id, newId);
          await tgSend(cfg.tgToken, String(newId), chat.thread_id, text, log);
        }
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: 'Endpoint tidak ada.' });
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((e) => {
      log.error(`web: ${e.stack || e.message}`);
      if (!res.headersSent) json(res, e.message === 'bad json' || e.message === 'too large' ? 400 : 500, { error: 'Terjadi kesalahan, cek log service.' });
    });
  });
  server.listen(cfg.port, cfg.bind, () => log.info(`Web admin: http://${cfg.bind}:${cfg.port}`));
  return server;
}

// ------------------------------------------------------------------- main --
async function main() {
  if (await cli()) return;

  const db = openDb(cfg.dbFile);
  const envCfg = { ...cfg };
  settings.apply(db, cfg);
  if (cfg.seedChatId && !db.listChats().length) {
    db.addChat(defaultChat({ chat_id: cfg.seedChatId, thread_id: cfg.seedThreadId, name: 'Dari .env' }));
    log.info(`TELEGRAM_CHAT_ID ${cfg.seedChatId} dari .env didaftarkan sebagai penerima`);
  }

  if (args.has('--once') || args.has('--dry-run')) {
    try { await pollOnce(cfg, db, log, { dryRun: args.has('--dry-run') }); }
    catch (e) { log.error(e.message); process.exitCode = 1; }
    db.close();
    return;
  }

  const poller = new Poller(cfg, db, log);
  let server = null;
  if (!args.has('--no-web')) {
    if (!cfg.adminPassword && !cfg.adminPasswordHash) {
      log.error('ADMIN_PASSWORD atau ADMIN_PASSWORD_HASH belum di-set di .env (atau jalankan dengan --no-web).');
      process.exit(1);
    }
    server = startWeb(db, poller, envCfg);
  }
  poller.start();

  const shutdown = () => {
    log.info('Berhenti...');
    poller.stop();
    if (server) server.close();
    setTimeout(() => { db.close(); process.exit(0); }, 300);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => { log.error(e.stack || e.message); process.exit(1); });
