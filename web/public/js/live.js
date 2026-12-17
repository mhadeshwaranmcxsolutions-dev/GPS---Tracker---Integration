import { renderHeader, api, escapeHtml, timeAgo, fmtSpeed, baseMap } from './common.js';

renderHeader('/');
const REFRESH_MS = 10_000;
const STALE_MS = 15 * 60 * 1000;
const map = baseMap('map');
const markers = new Map(); // vehicle id -> marker
let firstLoad = true;
let latest = [];

const COLORS = { moving: '#1f9d55', stopped: '#2f6fd6', stale: '#9aa1ad' };

function state(v) {
  if (!v.recorded_at) return 'none';
  if (Date.now() - new Date(v.recorded_at).getTime() > STALE_MS) return 'stale';
  return v.speed > 3 ? 'moving' : 'stopped';
}

function icon(v) {
  const color = COLORS[state(v)] || COLORS.stale;
  const rotate = v.heading ?? 0;
  const arrow = v.heading !== null && state(v) === 'moving';
  return L.divIcon({
    className: '',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `<svg width="26" height="26" viewBox="0 0 26 26" style="transform:rotate(${arrow ? rotate : 0}deg)">
      <circle cx="13" cy="13" r="10" fill="${color}" stroke="#fff" stroke-width="3"/>
      ${arrow ? '<path d="M13 6 L17.5 15 L13 12.5 L8.5 15 Z" fill="#fff"/>' : ''}</svg>`,
  });
}

function popup(v) {
  return `<b>${escapeHtml(v.name)}</b><br>${escapeHtml(v.plate_number)}<br>
    Speed: ${fmtSpeed(v.speed)}<br>Updated: ${timeAgo(v.recorded_at)}<br>
    <span class="muted">${new Date(v.recorded_at).toLocaleString()}</span>`;
}

function renderList() {
  const list = document.getElementById('list');
  if (latest.length === 0) {
    list.innerHTML = '<p class="muted" style="padding:16px">No active lorries yet. Add one on the <a href="/vehicles">Vehicles</a> page.</p>';
    return;
  }
  list.innerHTML = latest.map((v) => `
    <div class="lorry" data-id="${v.id}">
      <i class="dot ${state(v)}"></i>
      <span class="name">${escapeHtml(v.name)}</span>
      <span class="speed">${v.recorded_at ? fmtSpeed(v.speed) : ''}</span>
      <span class="meta">${escapeHtml(v.plate_number)} · ${v.recorded_at ? 'updated ' + timeAgo(v.recorded_at) : 'no position yet'}</span>
    </div>`).join('');
}

document.getElementById('list').addEventListener('click', (e) => {
  const row = e.target.closest('.lorry');
  const m = row && markers.get(Number(row.dataset.id));
  if (m) { map.setView(m.getLatLng(), Math.max(map.getZoom(), 15)); m.openPopup(); }
});

async function refresh() {
  try {
    const data = await api('/api/live');
    latest = data.vehicles;
    const seen = new Set();
    for (const v of latest) {
      if (v.lat === null) continue;
      seen.add(v.id);
      let m = markers.get(v.id);
      if (!m) {
        m = L.marker([v.lat, v.lon]).addTo(map).bindPopup('');
        m.bindTooltip(escapeHtml(v.name), { permanent: true, direction: 'right', offset: [12, 0], className: 'lorry-label' });
        markers.set(v.id, m);
      }
      m.setLatLng([v.lat, v.lon]).setIcon(icon(v)).setPopupContent(popup(v));
    }
    for (const [id, m] of markers) if (!seen.has(id)) { m.remove(); markers.delete(id); }
    if (firstLoad && markers.size) {
      map.fitBounds(L.latLngBounds([...markers.values()].map((m) => m.getLatLng())).pad(0.2), { maxZoom: 15 });
      firstLoad = false;
    }
    renderList();
    document.getElementById('updated').textContent = `refreshed ${new Date().toLocaleTimeString()}`;
  } catch (e) {
    document.getElementById('updated').textContent = 'connection problem, retrying…';
  }
}

refresh();
setInterval(refresh, REFRESH_MS);
