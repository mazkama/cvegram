'use strict';
// Minimal Telegram Bot API client (built-in fetch).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class TelegramError extends Error {
  constructor(code, description, parameters) {
    super(`${code || ''} ${description || ''}`.trim());
    this.code = code;
    this.description = description;
    this.parameters = parameters || {};
  }
}

async function tgCall(token, method, payload = {}, log = console) {
  if (!token) throw new TelegramError(0, 'TELEGRAM_BOT_TOKEN belum di-set di .env');
  for (let attempt = 0; attempt < 5; attempt++) {
    let res, body;
    try {
      res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      body = await res.json().catch(() => ({}));
    } catch (e) {
      // never log the URL: it contains the bot token
      log.warn(`Telegram network error (${e.cause?.code || e.name}), coba lagi`);
      await sleep(5000 * (attempt + 1));
      continue;
    }
    if (res.ok && body.ok) return body.result;
    if (res.status === 429) {
      const wait = ((body.parameters && body.parameters.retry_after) || 30) + 1;
      log.warn(`Telegram rate limit, tunggu ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    throw new TelegramError(res.status, body.description || res.statusText, body.parameters);
  }
  throw new TelegramError(0, `Telegram ${method} gagal setelah beberapa percobaan`);
}

function tgSend(token, chatId, threadId, text, log) {
  const payload = { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
  if (threadId) payload.message_thread_id = Number(threadId);
  return tgCall(token, 'sendMessage', payload, log);
}

/** Chats (and forum topics) that sent updates to the bot in the last 24h. */
async function tgSeenChats(token, log) {
  const updates = await tgCall(token, 'getUpdates', {
    allowed_updates: ['message', 'channel_post', 'my_chat_member', 'edited_message'],
  }, log);
  const chats = new Map();
  for (const u of updates) {
    for (const key of ['message', 'channel_post', 'my_chat_member', 'edited_message']) {
      const msg = u[key];
      if (!msg) continue;
      const ch = msg.chat;
      const thread = msg.is_topic_message && msg.message_thread_id ? String(msg.message_thread_id) : '';
      let name = ch.title || ch.username || [ch.first_name, ch.last_name].filter(Boolean).join(' ');
      const topic = msg.reply_to_message?.forum_topic_created?.name;
      if (thread) name += topic ? ` / ${topic}` : ` / topic ${thread}`;
      chats.set(`${ch.id}|${thread}`, { chat_id: String(ch.id), thread_id: thread, kind: ch.type, name });
    }
  }
  return [...chats.values()];
}

module.exports = { TelegramError, tgCall, tgSend, tgSeenChats };
