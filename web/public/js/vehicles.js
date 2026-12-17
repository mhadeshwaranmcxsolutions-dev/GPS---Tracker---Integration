import { renderHeader, api, escapeHtml, timeAgo, showMsg } from './common.js';

renderHeader('/vehicles');
const $ = (id) => document.getElementById(id);
let vehicles = [];
let editing = null;

function row(v) {
  if (editing === v.id) {
    return `<tr data-id="${v.id}">
      <td><input name="name" value="${escapeHtml(v.name)}" maxlength="100"></td>
      <td><input name="plate_number" value="${escapeHtml(v.plate_number)}" maxlength="20"></td>
      <td><input name="device_id" value="${escapeHtml(v.device_id)}" maxlength="32"></td>
      <td colspan="2"></td>
      <td><div class="row-actions"><button data-act="save">Save</button><button class="secondary" data-act="cancel">Cancel</button></div></td></tr>`;
  }
  return `<tr data-id="${v.id}" class="${v.active ? '' : 'inactive'}">
    <td>${escapeHtml(v.name)}</td>
    <td>${escapeHtml(v.plate_number)}</td>
    <td><code>${escapeHtml(v.device_id)}</code></td>
    <td><span class="badge ${v.active ? '' : 'off'}">${v.active ? 'Active' : 'Inactive'}</span></td>
    <td>${v.last_seen ? `<a href="/history?vehicle=${v.id}">${timeAgo(v.last_seen)}</a>` : '<span class="muted">never</span>'}</td>
    <td><div class="row-actions">
      <button class="secondary" data-act="edit">Edit</button>
      ${v.active ? '<button class="danger" data-act="toggle">Deactivate</button>' : '<button class="secondary" data-act="toggle">Activate</button>'}
    </div></td></tr>`;
}

async function load() {
  vehicles = await api('/api/vehicles');
  $('rows').innerHTML = vehicles.length ? vehicles.map(row).join('') : '<tr><td colspan="6" class="muted">No lorries yet.</td></tr>';
}

$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/vehicles', { method: 'POST', body: { name: $('name').value, plate_number: $('plate').value, device_id: $('device').value } });
    e.target.reset();
    showMsg($('addMsg'), 'Lorry added. Point its tracker at this server and it will appear on the live map.', 'ok');
    await load();
  } catch (err) { showMsg($('addMsg'), err.message); }
});

$('rows').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const tr = btn.closest('tr');
  const v = vehicles.find((x) => x.id === Number(tr.dataset.id));
  $('listMsg').className = 'msg';
  try {
    if (btn.dataset.act === 'edit') { editing = v.id; return load(); }
    if (btn.dataset.act === 'cancel') { editing = null; return load(); }
    if (btn.dataset.act === 'save') {
      const val = (n) => tr.querySelector(`[name=${n}]`).value;
      await api(`/api/vehicles/${v.id}`, { method: 'PUT', body: { name: val('name'), plate_number: val('plate_number'), device_id: val('device_id'), active: v.active } });
      editing = null;
    }
    if (btn.dataset.act === 'toggle') {
      if (v.active && !confirm(`Deactivate ${v.name}? Its tracker data will be ignored until you activate it again.`)) return;
      await api(`/api/vehicles/${v.id}`, { method: 'PUT', body: { ...v, active: !v.active } });
    }
    await load();
  } catch (err) { showMsg($('listMsg'), err.message); }
});

load().catch((err) => showMsg($('listMsg'), err.message));
