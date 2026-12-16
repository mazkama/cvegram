'use strict';
// NVD CVE API 2.0 client + filtering + Telegram message formatting.
const NVD_URL = 'https://services.nvd.nist.gov/rest/json/cves/2.0';
const SEVERITY_ICON = { CRITICAL: '🟥', HIGH: '🟧', MEDIUM: '🟨', LOW: '🟩', NONE: '⬜' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ISO-8601 with ms + offset, e.g. 2026-12-16T10:00:00.000+00:00
const nvdFmt = (d) => d.toISOString().replace('Z', '+00:00');

/** All CVEs published in [start, end] (pagination + retries). */
async function fetchNewCves(cfg, start, end, log) {
  const headers = { 'user-agent': 'cvegram/1.0' };
  if (cfg.nvdApiKey) headers.apiKey = cfg.nvdApiKey;
  const pause = cfg.nvdApiKey ? 1000 : 6000; // 50 vs 5 requests / 30 s
  const results = [];
  let startIndex = 0;
  for (;;) {
    const qs = new URLSearchParams({
      pubStartDate: nvdFmt(start), pubEndDate: nvdFmt(end), resultsPerPage: '2000', startIndex: String(startIndex),
    });
    const url = `${NVD_URL}?${qs}&noRejected`;
    let data = null;
    for (let attempt = 0; attempt < 5 && !data; attempt++) {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(60000) });
        if (!res.ok) throw new Error(`HTTP ${res.status} ${res.headers.get('message') || ''}`.trim());
        data = await res.json();
      } catch (e) {
        const wait = 10 * (attempt + 1);
        log.warn(`NVD request gagal (${e.cause?.code || e.message}), coba lagi ${wait}s`);
        await sleep(wait * 1000);
      }
    }
    if (!data) throw new Error('NVD API tidak bisa diakses setelah 5x percobaan');
    const vulns = data.vulnerabilities || [];
    vulns.forEach((v) => results.push(v.cve));
    startIndex += data.resultsPerPage || vulns.length;
    if (!vulns.length || startIndex >= (data.totalResults || 0)) break;
    await sleep(pause);
  }
  return results;
}

/** { score, severity, version } from the newest CVSS available, NVD's own (Primary) first. */
function bestMetric(cve) {
  const m = cve.metrics || {};
  for (const key of ['cvssMetricV40', 'cvssMetricV31', 'cvssMetricV30', 'cvssMetricV2']) {
    const items = [...(m[key] || [])];
    if (!items.length) continue;
    items.sort((a, b) => (a.type === 'Primary' ? 0 : 1) - (b.type === 'Primary' ? 0 : 1));
    const it = items[0];
    const d = it.cvssData || {};
    return { score: d.baseScore ?? null, severity: String(d.baseSeverity || it.baseSeverity || '').toUpperCase(), version: d.version || '' };
  }
  return { score: null, severity: '', version: '' };
}

const description = (cve) => ((cve.descriptions || []).find((d) => d.lang === 'en') || {}).value || '';

const splitKeywords = (s) => String(s || '').split(/[,\n]/).map((k) => k.trim().toLowerCase()).filter(Boolean);

function passesFilter(chat, cve) {
  const { score } = bestMetric(cve);
  if (score === null) { if (!chat.include_unscored) return false; }
  else if (score < Number(chat.min_cvss)) return false;
  const kws = splitKeywords(chat.keywords);
  if (kws.length) {
    const text = `${cve.id} ${description(cve)} ${JSON.stringify(cve.configurations || [])}`.toLowerCase();
    if (!kws.some((k) => text.includes(k))) return false;
  }
  return true;
}

function formatMessage(cve) {
  const { score, severity, version } = bestMetric(cve);
  const sevTxt = score !== null
    ? `${SEVERITY_ICON[severity] || '⬜'} ${severity} (${score}, CVSS ${version})`
    : '⬜ Belum ada skor';
  let desc = description(cve);
  if (desc.length > 900) desc = desc.slice(0, 900).replace(/\s+\S*$/, '') + '…';
  const cwes = [...new Set((cve.weaknesses || []).flatMap((w) => (w.description || []).map((d) => d.value))
    .filter((v) => String(v).startsWith('CWE-')))].sort();
  const refs = (cve.references || []).map((r) => r.url).slice(0, 3);
  const published = String(cve.published || '').slice(0, 16).replace('T', ' ');

  const lines = [`🛡 <b>${esc(cve.id)}</b>`, sevTxt, `📅 Published: ${esc(published)} UTC`];
  if (cwes.length) lines.push('🏷 ' + esc(cwes.join(', ')));
  lines.push('', esc(desc), '');
  lines.push(`🔗 <a href="https://nvd.nist.gov/vuln/detail/${esc(cve.id)}">NVD</a> | `
    + `<a href="https://www.cve.org/CVERecord?id=${esc(cve.id)}">CVE.org</a>`);
  refs.forEach((r) => lines.push(`• <a href="${esc(r)}">${esc(r.slice(0, 70))}</a>`));
  return lines.join('\n');
}

module.exports = { fetchNewCves, bestMetric, description, passesFilter, formatMessage, nvdFmt, esc, sleep };
