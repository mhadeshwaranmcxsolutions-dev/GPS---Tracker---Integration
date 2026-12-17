// Fake lorries driving loops around Kuala Lumpur.
// Sends OsmAnd-format HTTP requests, exactly like the Traccar Client phone app.
//
//   RECEIVER_URL   where to send (default http://localhost:5055)
//   DEVICES        comma-separated device IDs (default SIM001,SIM002,SIM003)
//   INTERVAL_SEC   seconds between reports (default 5)

const RECEIVER_URL = process.env.RECEIVER_URL || 'http://localhost:5055';
const DEVICES = (process.env.DEVICES || 'SIM001,SIM002,SIM003').split(',').map((s) => s.trim()).filter(Boolean);
const INTERVAL_SEC = Number(process.env.INTERVAL_SEC || 5);

// Rough loops along real KL roads: [lat, lon]
const ROUTES = [
  // City centre loop: KLCC -> Bukit Bintang -> Chinatown -> Chow Kit -> KLCC
  [[3.1579, 101.7116], [3.1466, 101.7108], [3.1440, 101.7005], [3.1420, 101.6963], [3.1485, 101.6950],
   [3.1600, 101.6980], [3.1650, 101.6990], [3.1636, 101.7070], [3.1579, 101.7116]],
  // Federal Highway: KL Sentral -> Petaling Jaya -> Subang -> back
  [[3.1340, 101.6865], [3.1200, 101.6700], [3.1050, 101.6400], [3.0900, 101.6180], [3.0780, 101.5900],
   [3.0650, 101.5700], [3.0780, 101.5900], [3.0900, 101.6180], [3.1050, 101.6400], [3.1200, 101.6700], [3.1340, 101.6865]],
  // North: Sentul -> Kepong -> Selayang -> back via MRR2
  [[3.1800, 101.6930], [3.1950, 101.6800], [3.2100, 101.6450], [3.2350, 101.6500], [3.2450, 101.6650],
   [3.2250, 101.6950], [3.2000, 101.7100], [3.1800, 101.6930]],
];

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

function distM([la1, lo1], [la2, lo2]) {
  const R = 6371000;
  const h = Math.sin(rad(la2 - la1) / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(rad(lo2 - lo1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function bearing([la1, lo1], [la2, lo2]) {
  const y = Math.sin(rad(lo2 - lo1)) * Math.cos(rad(la2));
  const x = Math.cos(rad(la1)) * Math.sin(rad(la2)) - Math.sin(rad(la1)) * Math.cos(rad(la2)) * Math.cos(rad(lo2 - lo1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

const lorries = DEVICES.map((id, i) => ({
  id,
  route: ROUTES[i % ROUTES.length],
  seg: 0,        // current segment index
  along: 0,      // metres travelled along current segment
  stopLeft: 0,   // seconds left in a stop (traffic light / delivery)
  speedKmh: 40,
}));

function step(l) {
  if (l.stopLeft > 0) {
    l.stopLeft -= INTERVAL_SEC;
    l.speedKmh = 0;
  } else {
    if (Math.random() < 0.004 * INTERVAL_SEC) l.stopLeft = 15 + Math.random() * 60; // a stop every ~4 min on average
    // drift speed between 20 and 80 km/h
    l.speedKmh = Math.min(80, Math.max(20, l.speedKmh + (Math.random() - 0.5) * 15));
    let metres = (l.speedKmh / 3.6) * INTERVAL_SEC;
    while (metres > 0) {
      const a = l.route[l.seg], b = l.route[(l.seg + 1) % l.route.length];
      const left = distM(a, b) - l.along;
      if (metres < left) { l.along += metres; metres = 0; } else { metres -= left; l.seg = (l.seg + 1) % l.route.length; l.along = 0; }
    }
  }
  const a = l.route[l.seg], b = l.route[(l.seg + 1) % l.route.length];
  const f = l.along / (distM(a, b) || 1);
  return { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f, heading: bearing(a, b) };
}

async function send(l) {
  const { lat, lon, heading } = step(l);
  const params = new URLSearchParams({
    id: l.id,
    lat: lat.toFixed(6),
    lon: lon.toFixed(6),
    timestamp: String(Math.floor(Date.now() / 1000)),
    speed: (l.speedKmh / 1.852).toFixed(1), // OsmAnd speed is in knots
    bearing: heading.toFixed(0),
    ignition: 'true',
  });
  try {
    const res = await fetch(`${RECEIVER_URL}/?${params}`, { method: 'POST' });
    if (!res.ok) console.log(`${l.id}: receiver said ${res.status} ${await res.text()}`);
  } catch (e) {
    console.log(`${l.id}: cannot reach receiver (${e.cause?.code || e.message})`);
  }
}

console.log(`simulating ${DEVICES.join(', ')} -> ${RECEIVER_URL} every ${INTERVAL_SEC}s`);
const tick = () => Promise.all(lorries.map(send));
tick();
setInterval(tick, INTERVAL_SEC * 1000);
