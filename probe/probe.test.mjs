import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_SNAPSHOT_AGE_MS, buildMonitorSnapshot } from './snapshot.mjs';

const NOW = Date.parse('2026-07-26T12:00:00.000Z');
const liveSnapshot = {
  generatedAt: '2026-07-26T11:58:00.000Z',
  overall: 'operational',
  services: [{ key: 'app', label: 'PostCoaster app', state: 'operational', uptime90d: 99.98 }],
  incidents: [],
};

test('live + healthy → reports the app snapshot as-is', () => {
  const s = buildMonitorSnapshot({ statusResult: { ok: true, snapshot: liveSnapshot }, healthOk: true, previous: null, now: NOW });
  assert.equal(s.overall, 'operational');
  assert.equal(s.source, 'live');
  assert.equal(s.appReachable, true);
  assert.equal(s.note, null);
  assert.equal(s.services[0].key, 'app');
});

test('health probe fails → declares the app DOWN regardless of cached detail', () => {
  const s = buildMonitorSnapshot({ statusResult: { ok: true, snapshot: liveSnapshot }, healthOk: false, previous: null, now: NOW });
  assert.equal(s.overall, 'down');
  assert.equal(s.appReachable, false);
  assert.match(s.note, /not responding/i);
});

test('reachable but /api/status unreadable → last-known services, marked stale + degraded', () => {
  const previous = { services: [{ key: 'app', label: 'PostCoaster app', state: 'operational', uptime90d: 99.9 }], incidents: [{ id: 'i1' }] };
  const s = buildMonitorSnapshot({ statusResult: { ok: false, reason: 'timeout' }, healthOk: true, previous, now: NOW });
  assert.equal(s.source, 'stale');
  assert.equal(s.overall, 'degraded');
  assert.equal(s.services[0].key, 'app'); // carried over from previous
  assert.equal(s.incidents[0].id, 'i1');
  assert.match(s.note, /last known/i);
});

test('first run, nothing reachable → empty + down, never a false all-clear', () => {
  const s = buildMonitorSnapshot({ statusResult: { ok: false }, healthOk: false, previous: null, now: NOW });
  assert.equal(s.overall, 'down');
  assert.deepEqual(s.services, []);
  assert.equal(s.appReachable, false);
});

test('a live incident/maintenance overall is preserved when healthy', () => {
  const s = buildMonitorSnapshot({ statusResult: { ok: true, snapshot: { ...liveSnapshot, overall: 'degraded' } }, healthOk: true, previous: null, now: NOW });
  assert.equal(s.overall, 'degraded');
});

test('a successful reply with an old or missing generatedAt is last-known, not live', () => {
  const previous = { services: [{ key: 'app', label: 'PostCoaster app', state: 'down' }], incidents: [{ id: 'i1' }] };
  for (const generatedAt of ['2026-07-26T10:00:00.000Z', undefined, 'not a date']) {
    const statusResult = { ok: true, snapshot: { ...liveSnapshot, generatedAt } };
    const s = buildMonitorSnapshot({ statusResult, healthOk: true, previous, now: NOW });
    assert.equal(s.source, 'stale');
    assert.equal(s.overall, 'degraded');
    assert.match(s.note, /last known/i);
    assert.equal(s.services[0].state, 'down'); // newer than the old reply

    const first = buildMonitorSnapshot({ statusResult, healthOk: true, previous: null, now: NOW });
    assert.equal(first.source, 'stale');
    assert.equal(first.services[0].key, 'app'); // nothing better to show
  }
});

test('a reply exactly at the age limit is still live', () => {
  const generatedAt = new Date(NOW - MAX_SNAPSHOT_AGE_MS).toISOString();
  const s = buildMonitorSnapshot({ statusResult: { ok: true, snapshot: { ...liveSnapshot, generatedAt } }, healthOk: true, previous: null, now: NOW });
  assert.equal(s.source, 'live');
});
