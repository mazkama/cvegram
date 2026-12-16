'use strict';
// Single admin password/PIN, in-memory sessions, login brute-force lock.
const crypto = require('node:crypto');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${key}`;
}

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

function verifyPassword(cfg, pw) {
  pw = String(pw || '');
  if (cfg.adminPasswordHash) {
    const [algo, salt, key] = cfg.adminPasswordHash.split('$');
    if (algo !== 'scrypt' || !salt || !key) return false;
    const calc = crypto.scryptSync(pw, salt, 64);
    const want = Buffer.from(key, 'hex');
    return want.length === calc.length && crypto.timingSafeEqual(calc, want);
  }
  if (!cfg.adminPassword) return false;
  return crypto.timingSafeEqual(sha(pw), sha(cfg.adminPassword));
}

const safeEqual = (a, b) => typeof a === 'string' && typeof b === 'string'
  && crypto.timingSafeEqual(sha(a), sha(b));

class Sessions {
  constructor(ttlMs) { this.ttl = ttlMs; this.map = new Map(); }

  create() {
    const now = Date.now();
    for (const [k, v] of this.map) if (v.exp < now) this.map.delete(k);
    const token = crypto.randomBytes(32).toString('base64url');
    this.map.set(token, { exp: now + this.ttl, csrf: crypto.randomBytes(24).toString('base64url') });
    return token;
  }

  get(token) {
    if (!token) return null;
    const s = this.map.get(token);
    if (s && s.exp > Date.now()) return s;
    this.map.delete(token);
    return null;
  }

  drop(token) { this.map.delete(token); }
}

/** 5 wrong attempts -> locked 15 minutes (per client IP). */
class Throttle {
  constructor(max = 5, lockMs = 15 * 60e3) { Object.assign(this, { max, lockMs, map: new Map() }); }

  blockedFor(ip) {
    const e = this.map.get(ip);
    if (!e || e.n < this.max) return 0;
    const left = e.until - Date.now();
    if (left <= 0) { this.map.delete(ip); return 0; }
    return left;
  }

  fail(ip) {
    const e = this.map.get(ip) || { n: 0, until: 0 };
    e.n++;
    if (e.n >= this.max) e.until = Date.now() + this.lockMs;
    this.map.set(ip, e);
  }

  ok(ip) { this.map.delete(ip); }
}

module.exports = { hashPassword, verifyPassword, safeEqual, Sessions, Throttle };
