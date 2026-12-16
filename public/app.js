'use strict';
// Dashboard + guide logic. Plain JS, all data rendered with textContent (no innerHTML from data).

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

let CSRF = null;
let STATUS = null;
let wasRunning = false;

async function api(method, url, body) {
  const headers = { 'content-type': 'application/json' };
  if (CSRF) headers['x-csrf-token'] = CSRF;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) { location.href = '/login'; throw new Error('Belum login'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

let flashTimer;
function flash(msg, kind = 'ok') {
  const el = $('#flash');
  if (!el) return alert(msg);
  el.textContent = msg;
  el.className = `flash toast ${kind}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.add('hidden'), kind === 'err' ? 12000 : 6000);
}

function applyBrand(b) {
  if (!b) return;
  $$('[data-brand="name"]').forEach((el) => { el.textContent = b.name; });
  $$('[data-brand="tagline"]').forEach((el) => { el.textContent = b.tagline; });
  document.title = document.title.split(' · ')[0] + ' · ' + b.name;
}

const fmtTs = (iso) => (iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// ------------------------------------------------------------------ status --
async function loadStatus() {
  STATUS = await api('GET', '/api/status');
  CSRF = STATUS.csrf;
  applyBrand(STATUS.brand);
  const uname = STATUS.bot ? '@' + STATUS.bot.username : '@NamaBotKamu';
  $$('.botname').forEach((el) => { el.textContent = uname; });
  if ($('#interval')) $('#interval').textContent = STATUS.poll_interval_min;
  const st = STATUS.poller;
  if ($('#liveDot')) {
    $('#liveDot').className = 'dot' + (st.running ? ' busy' : (st.last_error || !STATUS.bot ? ' bad' : ''));
    $('#liveText').textContent = st.running ? 'Sedang cek…' : `Auto · ${STATUS.poll_interval_min} menit`;
  }
  if (!$('#stBot')) return;

  $('#stBot').replaceChildren(STATUS.bot
    ? h('span', null, h('span', { class: 'pill on' }, 'Online'), ' ', h('b', null, uname))
    : h('span', null, h('span', { class: 'pill bad' }, 'Bermasalah'), ' ', h('span', { class: 'muted' }, STATUS.bot_error || '')));
  $('#stLast').textContent = (st.running ? '⏳ sedang mengecek… ' : '') + fmtTs(st.last_run);
  const r = st.last_result;
  $('#stResult').textContent = r ? `${r.fetched} diambil · ${r.new} baru · ${r.sent} pesan ke ${r.chats} penerima` : '—';
  $('#stNext').textContent = `${fmtTs(st.next_run)} (tiap ${STATUS.poll_interval_min} menit)`;
  const err = $('#stError');
  err.textContent = st.last_error ? `Error terakhir: ${st.last_error}` : '';
  err.classList.toggle('hidden', !st.last_error);
  $('#btnPoll').disabled = st.running;

  if (wasRunning && !st.running) { loadChats(); loadHistory(); }
  wasRunning = st.running;
}

// ------------------------------------------------------------------- chats --
async function loadChats() {
  const chats = await api('GET', '/api/chats');
  $('#chatCount').textContent = String(chats.length);
  $('#chatEmpty').classList.toggle('hidden', chats.length > 0);
  $('#chatTable').classList.toggle('hidden', chats.length === 0);
  $('#chatRows').replaceChildren(...chats.map(chatRow));
}

function chatRow(c) {
  const filt = [h('div', null, `CVSS ≥ ${c.min_cvss}${c.include_unscored ? ' + tanpa skor' : ''}`)];
  if (c.keywords) filt.push(h('div', { class: 'muted' }, 'kata kunci: ' + (c.keywords.length > 80 ? c.keywords.slice(0, 80) + '…' : c.keywords)));
  const kind = (STATUS && STATUS.kinds[c.kind]) || c.kind;
  return h('tr', null,
    h('td', null, h('b', null, c.name), h('br'), h('span', { class: 'muted' }, kind)),
    h('td', null, h('code', null, c.chat_id), c.thread_id ? [h('br'), h('span', { class: 'muted' }, 'topic ' + c.thread_id)] : null),
    h('td', null, filt),
    h('td', null,
      h('span', { class: 'pill ' + (c.enabled ? 'on' : 'off') }, c.enabled ? 'Aktif' : 'Nonaktif'),
      c.last_error ? h('div', { class: 'err-txt' }, '⚠ ' + c.last_error) : null),
    h('td', { class: 'hide-sm' }, String(c.sent_count), h('br'), h('span', { class: 'muted' }, fmtTs(c.last_sent_at))),
    h('td', null, h('div', { class: 'actions' },
      h('button', { class: 'btn sm blue', onclick: () => openChatForm(c) }, 'Edit'),
      h('button', { class: 'btn sm lime', onclick: (e) => testChat(c, e.currentTarget) }, 'Tes'),
      h('button', { class: 'btn sm yellow', onclick: () => toggleChat(c) }, c.enabled ? 'Nonaktifkan' : 'Aktifkan'),
      h('button', { class: 'btn sm red', onclick: () => deleteChat(c) }, 'Hapus'))));
}

async function testChat(c, btn) {
  btn.disabled = true;
  try { await api('POST', `/api/chats/${c.id}/test`); flash(`Pesan tes terkirim ke "${c.name}". Cek Telegram-nya.`); }
  catch (e) { flash(e.message, 'err'); }
  finally { btn.disabled = false; loadChats(); }
}

async function toggleChat(c) {
  try { await api('POST', `/api/chats/${c.id}/toggle`); flash(`"${c.name}" ${c.enabled ? 'dinonaktifkan' : 'diaktifkan'}.`); loadChats(); }
  catch (e) { flash(e.message, 'err'); }
}

async function deleteChat(c) {
  if (!confirm(`Hapus penerima "${c.name}" (${c.chat_id})?`)) return;
  try { await api('DELETE', `/api/chats/${c.id}`); flash(`"${c.name}" dihapus.`); loadChats(); }
  catch (e) { flash(e.message, 'err'); }
}

// ------------------------------------------------------------- chat form ----
let editingId = null;

function openChatForm(chat, isPrefill = false) {
  editingId = chat && chat.id && !isPrefill ? chat.id : null;
  const d = { ...STATUS.defaults, ...(chat || {}) };
  const f = $('#chatForm');
  $('#chatDialogTitle').textContent = editingId ? 'Edit penerima' : 'Tambah penerima';
  $('#formError').classList.add('hidden');
  f.name.value = d.name || '';
  f.chat_id.value = d.chat_id || '';
  f.thread_id.value = d.thread_id || '';
  f.kind.value = STATUS.kinds[d.kind] ? d.kind : 'supergroup';
  f.min_cvss.value = d.min_cvss;
  f.keywords.value = d.keywords || '';
  f.include_unscored.checked = !!d.include_unscored;
  f.enabled.checked = !!d.enabled;
  $('#chatDialog').showModal();
  (d.chat_id ? f.name : f.chat_id).focus();
}

async function saveChat(ev) {
  ev.preventDefault();
  const f = $('#chatForm');
  const body = {
    name: f.name.value, chat_id: f.chat_id.value, thread_id: f.thread_id.value, kind: f.kind.value,
    min_cvss: f.min_cvss.value, keywords: f.keywords.value,
    include_unscored: f.include_unscored.checked, enabled: f.enabled.checked,
  };
  $('#btnSave').disabled = true;
  try {
    const saved = editingId ? await api('PUT', `/api/chats/${editingId}`, body) : await api('POST', '/api/chats', body);
    $('#chatDialog').close();
    flash(editingId ? `Perubahan "${saved.name}" disimpan.` : `Penerima "${saved.name}" ditambahkan. Klik "Tes" untuk mengecek.`);
    loadChats();
  } catch (e) {
    $('#formError').textContent = e.message;
    $('#formError').classList.remove('hidden');
  } finally {
    $('#btnSave').disabled = false;
  }
}

// ---------------------------------------------------------------- detect ----
async function loadDetect() {
  const box = $('#detectBody');
  box.textContent = 'Memuat…';
  try {
    const found = await api('GET', '/api/detect');
    if (!found.length) {
      box.replaceChildren(h('div', { class: 'flash err' },
        'Belum ada chat terdeteksi. Masukkan bot ke group/channel, kirim pesan di sana, lalu klik Muat ulang. '
        + 'Telegram hanya menyimpan pesan 24 jam terakhir.'));
      return;
    }
    box.replaceChildren(h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Nama'), h('th', null, 'Chat ID'), h('th', null, 'Topic'), h('th', null, 'Jenis'), h('th'))),
      h('tbody', null, found.map((c) => h('tr', null,
        h('td', null, c.name), h('td', null, h('code', null, c.chat_id)), h('td', null, c.thread_id || '—'), h('td', null, c.kind),
        h('td', null, c.registered
          ? h('span', { class: 'pill on' }, 'Sudah terdaftar')
          : h('button', { class: 'btn sm lime', onclick: () => { $('#detectDialog').close(); openChatForm(c, true); } }, '+ Tambahkan')))))));
  } catch (e) {
    box.replaceChildren(h('div', { class: 'flash err' }, e.message));
  }
}

// --------------------------------------------------------------- history ----
async function loadHistory() {
  const rows = await api('GET', '/api/history');
  $('#histEmpty').classList.toggle('hidden', rows.length > 0);
  $('#histTable').classList.toggle('hidden', rows.length === 0);
  $('#histRows').replaceChildren(...rows.map((r) => h('tr', null,
    h('td', null, fmtTs(r.ts)),
    h('td', null, h('a', { href: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(r.cve_id)}`, target: '_blank', rel: 'noopener' }, r.cve_id)),
    h('td', null, r.severity ? h('span', { class: `pill sev-${r.severity}` }, `${r.severity}${r.score != null ? ' ' + r.score : ''}`) : '—'),
    h('td', null, r.chat_name || ''))));
}

// ------------------------------------------------------------------ init ----
async function init() {
  $$('[data-action="logout"]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('POST', '/api/logout'); } finally { location.href = '/login'; }
  }));
  $$('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

  await loadStatus();
  if (!$('#chatRows')) return; // guide page

  const kindSel = $('#f_kind');
  kindSel.replaceChildren(...Object.entries(STATUS.kinds).map(([k, v]) => h('option', { value: k }, v)));
  $('#chatForm').addEventListener('submit', saveChat);
  $('#btnAdd').addEventListener('click', () => openChatForm(null));
  $('#btnDetect').addEventListener('click', () => { $('#detectDialog').showModal(); loadDetect(); });
  $('#btnDetectReload').addEventListener('click', loadDetect);
  $('#btnPoll').addEventListener('click', async () => {
    try { await api('POST', '/api/poll'); flash('Pengecekan dimulai. Status akan ter-update sendiri.'); wasRunning = true; loadStatus(); }
    catch (e) { flash(e.message, 'err'); }
  });

  await Promise.all([loadChats(), loadHistory()]);
  setInterval(() => loadStatus().catch(() => {}), 5000);
}

const READY = init();
READY.catch((e) => flash(e.message, 'err'));
