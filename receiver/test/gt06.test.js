import test from 'node:test';
import assert from 'node:assert/strict';
import { crcItu, buildPacket, splitPackets, decodeImei, decodeLocation } from '../src/protocols/gt06.js';

test('CRC-ITU matches the standard check value', () => {
  assert.equal(crcItu(Buffer.from('123456789')), 0x906e);
});

test('login packet round trip and IMEI decoding', () => {
  const pkt = buildPacket(0x01, Buffer.from('0352887071911849', 'hex'), 1);
  const { packets, rest } = splitPackets(Buffer.concat([Buffer.from([0x00]), pkt, pkt.subarray(0, 4)]));
  assert.equal(packets.length, 1);
  assert.equal(rest.length, 4);
  assert.equal(decodeImei(packets[0].content), '352887071911849');
});

test('location decoding (Kuala Lumpur, north/east, ACC on)', () => {
  const c = Buffer.alloc(31);
  Buffer.from([24, 5, 1, 8, 30, 0]).copy(c, 0);
  c[6] = 0xc9;
  c.writeUInt32BE(Math.round(3.139 * 1800000), 7);
  c.writeUInt32BE(Math.round(101.6869 * 1800000), 11);
  c[15] = 60;
  c.writeUInt16BE(0x1000 | 0x0400 | 180, 16); // valid, north, east, 180 deg
  c[26] = 1;
  const p = decodeLocation(0x22, c);
  assert.ok(Math.abs(p.lat - 3.139) < 1e-6);
  assert.ok(Math.abs(p.lon - 101.6869) < 1e-6);
  assert.equal(p.speed, 60);
  assert.equal(p.heading, 180);
  assert.equal(p.ignition, true);
  assert.equal(p.valid, true);
  assert.equal(p.recordedAt.toISOString(), '2024-05-01T08:30:00.000Z');
});
