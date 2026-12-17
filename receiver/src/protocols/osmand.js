// OsmAnd protocol over HTTP, used by the Traccar Client phone app and many apps.
//
// Accepts both styles:
//  1. Classic query/form parameters:
//       GET/POST /?id=123&lat=3.14&lon=101.69&timestamp=1700000000&speed=12&bearing=90
//     speed is in KNOTS (OsmAnd default).
//  2. JSON body sent by newer Traccar Client versions:
//       { "device_id": "123", "location": { "timestamp": "...",
//         "coords": { "latitude":..., "longitude":..., "speed": m/s, "heading": deg } } }
//
// Extra optional parameter: ignition=true|false

import http from 'node:http';

const KNOTS_TO_KMH = 1.852;
const MS_TO_KMH = 3.6;
const MAX_BODY = 256 * 1024;

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const bool = (v) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'boolean') return v;
  const s = String(v).toLowerCase();
  if (['true', '1', 'on', 'yes'].includes(s)) return true;
  if (['false', '0', 'off', 'no'].includes(s)) return false;
  return null;
};

export function parseTime(v) {
  if (v === undefined || v === null || v === '') return new Date();
  if (/^\d+(\.\d+)?$/.test(String(v))) {
    const n = Number(v);
    return new Date(n < 1e12 ? n * 1000 : n); // seconds or milliseconds
  }
  const s = String(v);
  // "yyyy-MM-dd HH:mm:ss" without a zone is treated as UTC
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return new Date(s.replace(' ', 'T') + 'Z');
  return new Date(s);
}

const nonNegative = (n) => (n === null || n < 0 ? null : n);

/** Classic key/value parameters -> normalized position */
export function fromParams(params) {
  const get = (k) => params.get(k) ?? undefined;
  let lat = num(get('lat'));
  let lon = num(get('lon'));
  if ((lat === null || lon === null) && get('location')) {
    const [a, b] = get('location').split(',');
    lat = num(a); lon = num(b);
  }
  const speedKnots = nonNegative(num(get('speed')));
  return {
    deviceId: (get('id') ?? get('deviceid') ?? '').trim(),
    lat, lon,
    speed: speedKnots === null ? null : round1(speedKnots * KNOTS_TO_KMH),
    heading: nonNegative(num(get('bearing') ?? get('heading'))),
    ignition: bool(get('ignition')),
    recordedAt: parseTime(get('timestamp')),
    protocol: 'osmand',
  };
}

/** JSON body (newer Traccar Client) -> list of normalized positions */
export function fromJson(body) {
  const deviceId = String(body.device_id ?? body.deviceId ?? body.id ?? '').trim();
  const locations = Array.isArray(body.location) ? body.location : [body.location];
  return locations.filter(Boolean).map((loc) => {
    const c = loc.coords ?? {};
    const speedMs = nonNegative(num(c.speed));
    return {
      deviceId,
      lat: num(c.latitude),
      lon: num(c.longitude),
      speed: speedMs === null ? null : round1(speedMs * MS_TO_KMH),
      heading: nonNegative(num(c.heading)),
      ignition: bool(loc.extras?.ignition ?? body.ignition),
      recordedAt: parseTime(loc.timestamp),
      protocol: 'osmand',
    };
  });
}

const round1 = (n) => Math.round(n * 10) / 10;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Turn any incoming request into normalized positions. Exported for tests. */
export function decodeRequest(url, contentType, rawBody) {
  const params = new URL(url, 'http://x').searchParams;
  const body = rawBody?.trim() ?? '';
  if (body.startsWith('{') || (contentType || '').includes('json')) {
    if (body) return fromJson(JSON.parse(body));
  } else if (body) {
    for (const [k, v] of new URLSearchParams(body)) params.set(k, v);
  }
  return [fromParams(params)];
}

export default {
  name: 'osmand',
  enabled: () => true,
  port: (env) => Number(env.OSMAND_PORT || 5055),
  start({ port, save, log }) {
    const server = http.createServer(async (req, res) => {
      const reply = (code, text) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end(text); };
      if (req.method !== 'GET' && req.method !== 'POST') return reply(405, 'method not allowed');
      if (req.url === '/health') return reply(200, 'ok');
      try {
        const raw = req.method === 'POST' ? await readBody(req) : '';
        const positions = decodeRequest(req.url, req.headers['content-type'], raw);
        if (positions.length === 0) return reply(400, 'no position');
        for (const p of positions) {
          const result = await save(p);
          if (result === 'unknown_device') {
            log(`rejected unregistered or inactive device "${p.deviceId}" from ${req.socket.remoteAddress}`);
            return reply(403, 'unknown device');
          }
          if (result !== 'saved') { log(`bad data from "${p.deviceId}": ${result}`); return reply(400, result); }
        }
        reply(200, 'OK');
      } catch (e) {
        log('error:', e.message);
        reply(e instanceof SyntaxError ? 400 : 500, 'error');
      }
    });
    return new Promise((resolve) => server.listen(port, '0.0.0.0', () => { log(`listening on HTTP port ${port}`); resolve(server); }));
  },
};
