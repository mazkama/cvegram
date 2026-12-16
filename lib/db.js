'use strict';
// SQLite storage (built-in node:sqlite, Node 22.5+). No npm packages.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chats(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  thread_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'supergroup',
  enabled INTEGER NOT NULL DEFAULT 1,
  min_cvss REAL NOT NULL DEFAULT 7,
  include_unscored INTEGER NOT NULL DEFAULT 0,
  keywords TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_sent_at TEXT,
  sent_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  UNIQUE(chat_id, thread_id)
);
CREATE TABLE IF NOT EXISTS seen(cve_id TEXT PRIMARY KEY, ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS history(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, cve_id TEXT, score REAL,
  severity TEXT, chat_ref INTEGER, chat_name TEXT);
`;

const CHAT_FIELDS = ['chat_id', 'thread_id', 'name', 'kind', 'enabled', 'min_cvss', 'include_unscored', 'keywords'];
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const plain = (r) => (r ? { ...r } : null);

function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);
  try { fs.chmodSync(file, 0o600); } catch { /* ignore */ }

  const tx = (fn) => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  return {
    nowIso,
    isUniqueError: (e) => /UNIQUE constraint failed/i.test(String(e && e.message)),

    listChats(onlyEnabled = false) {
      return db.prepare(`SELECT * FROM chats ${onlyEnabled ? 'WHERE enabled=1' : ''} ORDER BY name COLLATE NOCASE, id`)
        .all().map(plain);
    },
    getChat(id) { return plain(db.prepare('SELECT * FROM chats WHERE id=?').get(id)); },
    addChat(d) {
      const r = db.prepare(`INSERT INTO chats(${CHAT_FIELDS.join(',')},created_at) VALUES(${CHAT_FIELDS.map(() => '?').join(',')},?)`)
        .run(...CHAT_FIELDS.map((k) => d[k]), nowIso());
      return Number(r.lastInsertRowid);
    },
    updateChat(id, d) {
      db.prepare(`UPDATE chats SET ${CHAT_FIELDS.map((k) => k + '=?').join(',')}, last_error=NULL WHERE id=?`)
        .run(...CHAT_FIELDS.map((k) => d[k]), id);
    },
    deleteChat(id) { db.prepare('DELETE FROM chats WHERE id=?').run(id); },
    toggleChat(id) { db.prepare('UPDATE chats SET enabled = 1 - enabled WHERE id=?').run(id); },
    chatSent(id, n) {
      db.prepare('UPDATE chats SET sent_count=sent_count+?, last_sent_at=?, last_error=NULL WHERE id=?').run(n, nowIso(), id);
    },
    chatError(id, err) {
      db.prepare('UPDATE chats SET last_error=? WHERE id=?').run(`${nowIso()} — ${err}`.slice(0, 500), id);
    },
    setChatId(id, chatId) { db.prepare('UPDATE chats SET chat_id=? WHERE id=?').run(String(chatId), id); },

    metaGet(k) { const r = db.prepare('SELECT v FROM meta WHERE k=?').get(k); return r ? r.v : null; },
    metaSet(k, v) { db.prepare('INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)').run(k, String(v)); },
    metaDelete(k) { db.prepare('DELETE FROM meta WHERE k=?').run(k); },

    seenFilter(ids) {
      const out = new Set();
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const rows = db.prepare(`SELECT cve_id FROM seen WHERE cve_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk);
        rows.forEach((r) => out.add(r.cve_id));
      }
      return out;
    },
    seenAdd(ids) {
      const now = nowIso();
      const st = db.prepare('INSERT OR IGNORE INTO seen(cve_id,ts) VALUES(?,?)');
      tx(() => ids.forEach((id) => st.run(id, now)));
      const cutoff = new Date(Date.now() - 150 * 86400e3).toISOString().replace(/\.\d{3}Z$/, 'Z');
      db.prepare('DELETE FROM seen WHERE ts < ?').run(cutoff);
    },

    historyAdd(rows) {
      const st = db.prepare('INSERT INTO history(ts,cve_id,score,severity,chat_ref,chat_name) VALUES(?,?,?,?,?,?)');
      tx(() => rows.forEach((r) => st.run(r.ts, r.cve_id, r.score, r.severity, r.chat_ref, r.chat_name)));
      db.exec('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT 2000)');
    },
    historyRecent(limit = 30) {
      return db.prepare('SELECT * FROM history ORDER BY id DESC LIMIT ?').all(limit).map(plain);
    },
    close() { db.close(); },
  };
}

module.exports = { openDb, CHAT_FIELDS };
