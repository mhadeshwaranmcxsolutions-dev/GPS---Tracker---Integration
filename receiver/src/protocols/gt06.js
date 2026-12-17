// GT06 binary protocol over TCP (Concox / Jimi and many clones).
//
// STATUS: prepared but untested with a real device. Switched off by default
// (GT06_ENABLED=false). Test with your actual tracker model before relying on it;
// models differ slightly, and you may need to adjust the location parsing below.
//
// Packet layout:
//   0x78 0x78 | len(1) | protocol(1) | content | serial(2) | crc(2) | 0x0D 0x0A
//   0x79 0x79 | len(2) | ...same...            (long packets)
// len counts bytes from protocol through crc. CRC is CRC-16/X-25 (CRC-ITU) over len..serial.

import net from 'node:net';

const LOGIN = 0x01;
const GPS = 0x12;          // GT06 location
const HEARTBEAT = 0x13;    // status / heartbeat
const ALARM = 0x16;        // GT06 alarm with location
const GPS_2 = 0x22;        // GT06N / Concox location (includes ACC = ignition)
const ALARM_2 = 0x26;

export function crcItu(buf) {
  let crc = 0xffff;
  for (const b of buf) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
  }
  return (crc ^ 0xffff) & 0xffff;
}

/** Build a short (0x78 0x78) packet. Used for replies and in tests. */
export function buildPacket(protocol, content, serial) {
  const len = 1 + content.length + 2 + 2;
  const body = Buffer.concat([Buffer.from([len, protocol]), content, Buffer.from([serial >> 8, serial & 0xff])]);
  const crc = crcItu(body);
  return Buffer.concat([Buffer.from([0x78, 0x78]), body, Buffer.from([crc >> 8, crc & 0xff, 0x0d, 0x0a])]);
}

/**
 * Pull complete packets out of a buffer.
 * @returns {{ packets: {protocol:number, content:Buffer, serial:number}[], rest: Buffer }}
 */
export function splitPackets(buf) {
  const packets = [];
  let i = 0;
  while (buf.length - i >= 5) {
    const long = buf[i] === 0x79 && buf[i + 1] === 0x79;
    if (!long && !(buf[i] === 0x78 && buf[i + 1] === 0x78)) { i++; continue; } // resync
    const lenSize = long ? 2 : 1;
    const len = long ? buf.readUInt16BE(i + 2) : buf[i + 2];
    const total = 2 + lenSize + len + 2;
    if (buf.length - i < total) break; // wait for more data
    const lenStart = i + 2;
    const crcPos = lenStart + lenSize + len - 2;
    const expected = buf.readUInt16BE(crcPos);
    const ok = crcItu(buf.subarray(lenStart, crcPos)) === expected;
    if (ok) {
      const protoPos = lenStart + lenSize;
      packets.push({
        protocol: buf[protoPos],
        content: buf.subarray(protoPos + 1, crcPos - 2),
        serial: buf.readUInt16BE(crcPos - 2),
      });
    }
    i += ok ? total : 2;
  }
  return { packets, rest: buf.subarray(i) };
}

/** IMEI is sent as 8 BCD bytes, e.g. 0x03 0x52 ... -> "0352..." -> strip leading zero */
export function decodeImei(content) {
  return content.subarray(0, 8).toString('hex').replace(/^0/, '');
}

/** Location content for 0x12 / 0x16 / 0x22 / 0x26 -> partial normalized position */
export function decodeLocation(protocol, c) {
  const recordedAt = new Date(Date.UTC(2000 + c[0], c[1] - 1, c[2], c[3], c[4], c[5]));
  let lat = c.readUInt32BE(7) / 1800000;
  let lon = c.readUInt32BE(11) / 1800000;
  const speed = c[15]; // km/h
  const flags = c.readUInt16BE(16);
  const heading = flags & 0x03ff;
  if (!(flags & 0x0400)) lat = -lat;  // bit 10: 1 = north
  if (flags & 0x0800) lon = -lon;     // bit 11: 1 = west
  const valid = Boolean(flags & 0x1000);

  let ignition = null;
  if (protocol === GPS_2 && c.length >= 27) ignition = c[26] === 1; // after MCC(2) MNC(1) LAC(2) CellID(3)
  return { lat, lon, speed, heading, ignition, recordedAt, valid, protocol: 'gt06' };
}

export default {
  name: 'gt06',
  enabled: (env) => String(env.GT06_ENABLED).toLowerCase() === 'true',
  port: (env) => Number(env.GT06_PORT || 5023),
  start({ port, save, log }) {
    const server = net.createServer((socket) => {
      let pending = Buffer.alloc(0);
      let imei = null;
      socket.setTimeout(10 * 60 * 1000, () => socket.destroy());
      socket.on('error', () => {});
      socket.on('data', async (data) => {
        pending = Buffer.concat([pending, data]);
        if (pending.length > 64 * 1024) { socket.destroy(); return; }
        const { packets, rest } = splitPackets(pending);
        pending = rest;
        for (const p of packets) {
          try {
            if (p.protocol === LOGIN) {
              imei = decodeImei(p.content);
              log(`login from ${imei}`);
              socket.write(buildPacket(LOGIN, Buffer.alloc(0), p.serial));
            } else if (p.protocol === HEARTBEAT) {
              socket.write(buildPacket(HEARTBEAT, Buffer.alloc(0), p.serial));
            } else if ([GPS, GPS_2, ALARM, ALARM_2].includes(p.protocol)) {
              if (p.protocol === ALARM || p.protocol === ALARM_2) socket.write(buildPacket(p.protocol, Buffer.alloc(0), p.serial));
              if (!imei) continue;
              const pos = decodeLocation(p.protocol, p.content);
              if (!pos.valid) continue; // no GPS fix
              const result = await save({ deviceId: imei, ...pos });
              if (result === 'unknown_device') { log(`rejected unregistered device ${imei}`); socket.destroy(); return; }
              if (result !== 'saved') log(`bad data from ${imei}: ${result}`);
            }
          } catch (e) {
            log('error:', e.message);
          }
        }
      });
    });
    return new Promise((resolve) => server.listen(port, '0.0.0.0', () => { log(`listening on TCP port ${port}`); resolve(server); }));
  },
};
