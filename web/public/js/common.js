// Shared helpers for every signed-in page.

export function renderHeader(active) {
  const links = [['/', 'Live map'], ['/history', 'Trip history'], ['/vehicles', 'Vehicles']];
  const header = document.createElement('header');
  header.innerHTML = `
    <div class="brand">MCX <span>Lorry Tracking</span></div>
    <nav>${links.map(([href, text]) => `<a href="${href}" class="${href === active ? 'active' : ''}">${text}</a>`).join('')}</nav>
    <div class="user"><span id="whoami"></span><a href="/account">Account</a>
      <form method="post" action="/logout"><button class="link" type="submit">Sign out</button></form></div>`;
  document.body.prepend(header);
  api('/api/me').then((me) => { document.getElementById('whoami').textContent = me.username; }).catch(() => {});
}

export async function api(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 401) { location.href = '/login'; throw new Error('login required'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function timeAgo(iso, now = Date.now()) {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleString();
}

export const fmtSpeed = (kmh) => (kmh === null || kmh === undefined ? '–' : `${Math.round(kmh)} km/h`);

export function showMsg(el, text, kind = 'error') {
  el.textContent = text;
  el.className = `msg ${kind} show`;
}

export function baseMap(id) {
  const map = L.map(id).setView([3.139, 101.6869], 11); // Kuala Lumpur
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    // OpenStreetMap blocks tile requests that arrive without a Referer header.
    referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  return map;
}
