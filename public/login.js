'use strict';
fetch('/api/brand').then((r) => r.json()).then((b) => {
  document.querySelectorAll('[data-brand="name"]').forEach((el) => { el.textContent = b.name; });
  document.querySelectorAll('[data-brand="tagline"]').forEach((el) => { el.textContent = b.tagline; });
  document.title = 'Login · ' + b.name;
}).catch(() => {});
document.getElementById('loginForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const btn = document.getElementById('btnLogin');
  const flash = document.getElementById('flash');
  btn.disabled = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: document.getElementById('pw').value }),
    });
    if (res.ok) { location.href = '/'; return; }
    const data = await res.json().catch(() => ({}));
    flash.textContent = data.error || 'Login gagal.';
    flash.classList.remove('hidden');
    document.getElementById('pw').select();
  } finally {
    btn.disabled = false;
  }
});
