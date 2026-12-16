'use strict';
// Settings editable from the web panel. Stored in SQLite (meta table, key "setting:<name>")
// and applied on top of .env values. Removing a key = fall back to .env.

const FIELDS = {
  tg_token:                 { cfg: 'tgToken', type: 'secret' },
  nvd_api_key:              { cfg: 'nvdApiKey', type: 'secret' },
  poll_interval_min:        { cfg: 'pollInterval', type: 'int', min: 5, max: 1440, toCfg: (v) => v * 60, fromCfg: (v) => Math.round(v / 60) },
  initial_lookback_hours:   { cfg: 'initialLookbackHours', type: 'num', min: 0, max: 720 },
  max_per_run:              { cfg: 'maxPerRun', type: 'int', min: 1, max: 500 },
  default_min_cvss:         { cfg: 'defaultMinCvss', type: 'num', min: 0, max: 10 },
  default_include_unscored: { cfg: 'defaultIncludeUnscored', type: 'bool' },
  default_keywords:         { cfg: 'defaultKeywords', type: 'text', max: 2000 },
  session_hours:            { cfg: 'sessionHours', type: 'num', min: 1, max: 720 },
  app_name:                 { cfg: 'appName', type: 'str', min: 1, max: 40 },
  app_tagline:              { cfg: 'appTagline', type: 'str', min: 0, max: 60 },
};
const KEY = (k) => `setting:${k}`;
const PW_KEY = 'setting:admin_password_hash';

const toCfg = (f, v) => (f.toCfg ? f.toCfg(v) : v);
const fromCfg = (f, v) => (f.fromCfg ? f.fromCfg(v) : v);

/** Apply stored panel settings onto cfg (call once at startup). */
function apply(db, cfg) {
  for (const [k, f] of Object.entries(FIELDS)) {
    const raw = db.metaGet(KEY(k));
    if (raw != null) cfg[f.cfg] = toCfg(f, JSON.parse(raw));
  }
  const pw = db.metaGet(PW_KEY);
  if (pw) { cfg.adminPasswordHash = pw; cfg.adminPassword = ''; }
}

const mask = (s) => (s ? { set: true, hint: '••••' + String(s).slice(-4) } : { set: false, hint: '' });

/** Public view for the panel (secrets masked). */
function view(db, cfg) {
  const values = {}; const source = {}; const secrets = {};
  for (const [k, f] of Object.entries(FIELDS)) {
    source[k] = db.metaGet(KEY(k)) != null ? 'panel' : '.env';
    if (f.type === 'secret') secrets[k] = mask(cfg[f.cfg]);
    else values[k] = fromCfg(f, cfg[f.cfg]);
  }
  return {
    values, secrets, source,
    password_source: db.metaGet(PW_KEY) ? 'panel' : '.env',
    readonly: {
      ADMIN_BIND: cfg.bind, ADMIN_PORT: cfg.port, ADMIN_COOKIE_SECURE: cfg.cookieSecure,
      ADMIN_TRUST_PROXY: cfg.trustProxy, DB_FILE: cfg.dbFile, NODE: process.version,
    },
  };
}

/** Validate one value -> [value, error]. */
function validate(k, v) {
  const f = FIELDS[k];
  if (f.type === 'secret' || f.type === 'text') {
    v = String(v ?? '').trim();
    if (k === 'tg_token' && !/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(v)) return [null, 'Format token tidak valid (contoh: 123456789:AA...).'];
    if (k === 'nvd_api_key' && !/^[A-Za-z0-9-]{20,64}$/.test(v)) return [null, 'Format NVD API key tidak valid.'];
    if (f.type === 'text') v = v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).join(', ').slice(0, f.max);
    return [v, null];
  }
  if (f.type === 'str') {
    v = String(v ?? '').replace(/\s+/g, ' ').trim();
    if (v.length < f.min || v.length > f.max) return [null, `panjang ${f.min}–${f.max} karakter`];
    return [v, null];
  }
  if (f.type === 'bool') return [!!v, null];
  const n = Number(v);
  if (!Number.isFinite(n) || n < f.min || n > f.max || (f.type === 'int' && !Number.isInteger(n))) {
    return [null, `harus ${f.type === 'int' ? 'bilangan bulat' : 'angka'} ${f.min}–${f.max}`];
  }
  return [n, null];
}

/** Save (value) or reset to .env (null). Returns updated cfg prop. */
function set(db, cfg, envCfg, k, v) {
  const f = FIELDS[k];
  if (v === null) {
    db.metaDelete(KEY(k));
    cfg[f.cfg] = envCfg[f.cfg];
  } else {
    db.metaSet(KEY(k), JSON.stringify(v));
    cfg[f.cfg] = toCfg(f, v);
  }
}

function setPasswordHash(db, cfg, hash) {
  db.metaSet(PW_KEY, hash);
  cfg.adminPasswordHash = hash;
  cfg.adminPassword = '';
}

module.exports = { FIELDS, apply, view, validate, set, setPasswordHash };
