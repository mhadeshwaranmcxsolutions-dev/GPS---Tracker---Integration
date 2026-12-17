// Tracker receiver: starts one listener per enabled protocol.
// To add a new tracker type, create src/protocols/<name>.js exporting
// { name, enabled(env), start({ port, save, log }) } and list it in protocols/index.js.

import { protocols } from './protocols/index.js';
import { savePosition } from './store.js';
import { pool } from './db.js';

const log = (proto, ...args) => console.log(new Date().toISOString(), `[${proto}]`, ...args);

async function waitForDb() {
  for (let i = 1; ; i++) {
    try { await pool.query('SELECT 1'); return; } catch (e) {
      if (i >= 30) throw e;
      log('receiver', 'waiting for database...');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

await waitForDb();
for (const p of protocols) {
  if (!p.enabled(process.env)) { log(p.name, 'disabled'); continue; }
  await p.start({ port: p.port(process.env), save: savePosition, log: (...a) => log(p.name, ...a) });
}

const shutdown = async () => { await pool.end().catch(() => {}); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
