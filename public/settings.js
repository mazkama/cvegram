'use strict';
// Settings page. Uses helpers from app.js ($, $$, h, api, flash, loadStatus, STATUS, READY).

let SET = null;
const CARDS = {
  fTelegram: ['tg_token'],
  fNvd: ['nvd_api_key'],
  fSchedule: ['poll_interval_min', 'initial_lookback_hours', 'max_per_run'],
  fFilter: ['default_min_cvss', 'default_keywords', 'default_include_unscored'],
  fSession: ['session_hours'],
  fBrand: ['app_name', 'app_tagline'],
};
const RO_LABEL = {
  ADMIN_BIND: 'Alamat panel', ADMIN_PORT: 'Port panel', ADMIN_COOKIE_SECURE: 'Cookie HTTPS-only',
  ADMIN_TRUST_PROXY: 'Di belakang reverse proxy', DB_FILE: 'File database', NODE: 'Versi Node.js',
};

function renderBot() {
  if (!STATUS) return;
  if (STATUS.bot) {
    $('#setBotName').textContent = '@' + STATUS.bot.username;
    $('#setBotState').replaceChildren(h('span', { class: 'pill on' }, 'Online'), ' ', STATUS.bot.name || '');
  } else {
    $('#setBotName').textContent = 'Belum terhubung';
    $('#setBotState').replaceChildren(h('span', { class: 'pill bad' }, 'Offline'), ' ', STATUS.bot_error || '');
  }
  $('#pwWarn').classList.toggle('hidden', !STATUS.password_from_env_plain);
}

function renderSettings() {
  const v = SET.values;
  for (const k of ['poll_interval_min', 'initial_lookback_hours', 'max_per_run', 'default_min_cvss', 'session_hours']) {
    $('#s_' + k).value = v[k];
  }
  $('#s_default_keywords').value = v.default_keywords || '';
  $('#s_app_name').value = v.app_name || '';
  $('#s_app_tagline').value = v.app_tagline || '';
  $('#s_default_include_unscored').checked = !!v.default_include_unscored;
  for (const k of ['tg_token', 'nvd_api_key']) {
    const s = SET.secrets[k];
    const el = $('#s_' + k);
    el.value = '';
    el.placeholder = s.set ? `tersimpan ${s.hint} · isi untuk mengganti` : 'belum diisi';
  }
  for (const [form, keys] of Object.entries(CARDS)) {
    const fromPanel = keys.some((k) => SET.source[k] === 'panel');
    const tag = $(`#${form} .src`);
    tag.textContent = fromPanel ? 'Diatur di panel' : 'Dari .env';
    tag.className = 'src pill ' + (fromPanel ? 'on' : 'off');
    $(`#${form} [data-reset]`).classList.toggle('hidden', !fromPanel);
  }
  $('#roRows').replaceChildren(...Object.entries(SET.readonly).map(([k, val]) => h('tr', null,
    h('td', null, h('b', null, RO_LABEL[k] || k), h('br'), h('code', null, k)),
    h('td', null, typeof val === 'boolean' ? h('span', { class: 'pill ' + (val ? 'on' : 'off') }, val ? 'Ya' : 'Tidak') : String(val)))));
}

async function save(form, body, msg) {
  const btns = $$('button', form);
  btns.forEach((b) => { b.disabled = true; });
  try {
    SET = await api('PUT', '/api/settings', body);
    renderSettings();
    flash(msg);
    await loadStatus();
    renderBot();
  } catch (e) {
    flash(e.message, 'err');
  } finally {
    btns.forEach((b) => { b.disabled = false; });
  }
}

const num = (id) => Number($('#' + id).value);

function bind() {
  // show / hide secret inputs
  $$('[data-reveal]').forEach((b) => b.addEventListener('click', () => {
    const el = $('#' + b.dataset.reveal);
    el.type = el.type === 'password' ? 'text' : 'password';
    b.textContent = el.type === 'password' ? 'Lihat' : 'Sembunyi';
  }));
  // preset chips
  $$('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    const [id, val] = b.dataset.preset.split(':');
    $('#' + id).value = val;
  }));
  // reset card to .env
  for (const [form, keys] of Object.entries(CARDS)) {
    $(`#${form} [data-reset]`).addEventListener('click', () => {
      if (!confirm('Kembalikan pengaturan ini ke nilai dari .env?')) return;
      save($('#' + form), Object.fromEntries(keys.map((k) => [k, null])), 'Dikembalikan ke nilai .env.');
    });
  }

  $('#fTelegram').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const token = $('#s_tg_token').value.trim();
    if (!token) return flash('Isi token baru dulu (kosong = tidak berubah).', 'err');
    save(ev.currentTarget, { tg_token: token }, 'Token disimpan dan sudah terhubung ke Telegram.');
  });
  $('#btnTestToken').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/settings/test-token', { token: $('#s_tg_token').value.trim() });
      flash(`Token valid → @${r.username} (${r.name})${$('#s_tg_token').value ? '. Klik Simpan untuk memakai token ini.' : ''}`);
    } catch (e) { flash(e.message, 'err'); } finally { btn.disabled = false; }
  });

  $('#fNvd').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const key = $('#s_nvd_api_key').value.trim();
    if (!key) return flash('Isi API key dulu, atau pakai "Reset ke .env" untuk menghapus.', 'err');
    save(ev.currentTarget, { nvd_api_key: key }, 'NVD API key disimpan.');
  });

  $('#fSchedule').addEventListener('submit', (ev) => {
    ev.preventDefault();
    save(ev.currentTarget, {
      poll_interval_min: num('s_poll_interval_min'),
      initial_lookback_hours: num('s_initial_lookback_hours'),
      max_per_run: num('s_max_per_run'),
    }, 'Jadwal disimpan. Jadwal cek berikutnya sudah disesuaikan.');
  });

  $('#fFilter').addEventListener('submit', (ev) => {
    ev.preventDefault();
    save(ev.currentTarget, {
      default_min_cvss: num('s_default_min_cvss'),
      default_keywords: $('#s_default_keywords').value,
      default_include_unscored: $('#s_default_include_unscored').checked,
    }, 'Filter default disimpan.');
  });

  $('#fSession').addEventListener('submit', (ev) => {
    ev.preventDefault();
    save(ev.currentTarget, { session_hours: num('s_session_hours') }, 'Lama sesi disimpan.');
  });

  $('#fBrand').addEventListener('submit', (ev) => {
    ev.preventDefault();
    save(ev.currentTarget, { app_name: $('#s_app_name').value, app_tagline: $('#s_app_tagline').value }, 'Branding disimpan.');
  });

  $('#fPassword').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    try {
      await api('POST', '/api/settings/password', {
        current: $('#s_pw_current').value, next: $('#s_pw_next').value, confirm: $('#s_pw_confirm').value,
      });
      form.reset();
      flash('PIN berhasil diganti. Sesi di perangkat lain sudah dikeluarkan.');
      await loadStatus();
      renderBot();
    } catch (e) { flash(e.message, 'err'); }
  });
}

READY.then(async () => {
  bind();
  renderBot();
  SET = await api('GET', '/api/settings');
  renderSettings();
}).catch((e) => flash(e.message, 'err'));
