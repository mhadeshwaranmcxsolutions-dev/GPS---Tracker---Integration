import { renderHeader, api, escapeHtml, showMsg, baseMap, fmtSpeed } from './common.js';

renderHeader('/history');
const map = baseMap('map');
const layer = L.layerGroup().addTo(map);
const $ = (id) => document.getElementById(id);

// datetime-local needs "YYYY-MM-DDTHH:mm" in the browser's local time
const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
$('from').value = toLocalInput(startOfToday);
$('to').value = toLocalInput(new Date());

const vehicles = await api('/api/vehicles');
$('vehicle').innerHTML = vehicles.map((v) =>
  `<option value="${v.id}">${escapeHtml(v.name)} (${escapeHtml(v.plate_number)})${v.active ? '' : ' – inactive'}</option>`).join('');
const pre = new URLSearchParams(location.search).get('vehicle');
if (pre) $('vehicle').value = pre;

function distanceKm(points) {
  let km = 0;
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    km += 2 * R * Math.asin(Math.sqrt(h));
  }
  return km;
}

const dot = (color) => ({ radius: 7, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 });

$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('msg').className = 'msg';
  $('summary').innerHTML = '';
  layer.clearLayers();
  const from = new Date($('from').value), to = new Date($('to').value);
  try {
    const q = new URLSearchParams({ vehicle_id: $('vehicle').value, from: from.toISOString(), to: to.toISOString() });
    const { points, truncated } = await api(`/api/history?${q}`);
    if (points.length === 0) return showMsg($('msg'), 'No positions for this lorry in that time range.');
    const line = L.polyline(points.map((p) => [p.lat, p.lon]), { color: '#0b5cad', weight: 4, opacity: 0.85 }).addTo(layer);
    const first = points[0], last = points[points.length - 1];
    L.circleMarker([first.lat, first.lon], dot('#1f9d55')).bindTooltip(`Start · ${new Date(first.recorded_at).toLocaleString()}`).addTo(layer);
    L.circleMarker([last.lat, last.lon], dot('#c43d3d')).bindTooltip(`End · ${new Date(last.recorded_at).toLocaleString()}`).addTo(layer);
    map.fitBounds(line.getBounds().pad(0.1));
    const maxSpeed = Math.max(...points.map((p) => p.speed ?? 0));
    $('summary').innerHTML = `
      <div>Distance: <b>${distanceKm(points).toFixed(1)} km</b></div>
      <div>Top speed: <b>${fmtSpeed(maxSpeed)}</b></div>
      <div>First point: <b>${new Date(first.recorded_at).toLocaleString()}</b></div>
      <div>Last point: <b>${new Date(last.recorded_at).toLocaleString()}</b></div>
      <div class="muted">${points.length.toLocaleString()} GPS points${truncated ? ' (limit reached, choose a shorter range)' : ''}</div>`;
  } catch (err) {
    showMsg($('msg'), err.message);
  }
});
