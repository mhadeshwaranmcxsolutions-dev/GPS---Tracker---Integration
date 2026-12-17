import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRequest, parseTime } from '../src/protocols/osmand.js';

test('classic query string, speed in knots', () => {
  const [p] = decodeRequest('/?id=123456&lat=3.139&lon=101.6869&timestamp=1700000000&speed=10&bearing=90&ignition=true');
  assert.equal(p.deviceId, '123456');
  assert.equal(p.lat, 3.139);
  assert.equal(p.lon, 101.6869);
  assert.equal(p.speed, 18.5);
  assert.equal(p.heading, 90);
  assert.equal(p.ignition, true);
  assert.equal(p.recordedAt.toISOString(), '2023-11-14T22:13:20.000Z');
});

test('form-encoded POST body and deviceid alias', () => {
  const [p] = decodeRequest('/', 'application/x-www-form-urlencoded', 'deviceid=abc&location=3.1,101.7&timestamp=2024-01-01 10:00:00');
  assert.equal(p.deviceId, 'abc');
  assert.equal(p.lat, 3.1);
  assert.equal(p.lon, 101.7);
  assert.equal(p.recordedAt.toISOString(), '2024-01-01T10:00:00.000Z');
  assert.equal(p.ignition, null);
});

test('Traccar Client JSON body, speed in m/s', () => {
  const body = JSON.stringify({
    device_id: '999',
    location: { timestamp: '2024-05-01T08:00:00.000Z', coords: { latitude: 3.15, longitude: 101.71, speed: 10, heading: -1 } },
  });
  const [p] = decodeRequest('/', 'application/json', body);
  assert.equal(p.deviceId, '999');
  assert.equal(p.speed, 36);
  assert.equal(p.heading, null);
  assert.equal(p.recordedAt.toISOString(), '2024-05-01T08:00:00.000Z');
});

test('milliseconds timestamp', () => {
  assert.equal(parseTime('1700000000000').toISOString(), '2023-11-14T22:13:20.000Z');
});
