'use strict';

// 用 Node 內建 test runner：node --test
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  clamp,
  parseReading,
  validateBrokerUrl,
  validateTopic,
  computeStats,
  readingsToCsv,
  isStale,
  simulateReading
} = require('../assets/js/app.js');

test('parseReading：正常 JSON 字串', () => {
  const r = parseReading('{"vpp":1.23,"offset":1.65,"adc_min":1200,"adc_max":2700}');
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { vpp: 1.23, offset: 1.65, adc_min: 1200, adc_max: 2700 });
  assert.deepEqual(r.warnings, []);
});

test('parseReading：物件與數字字串、缺漏欄位', () => {
  const r = parseReading({ vpp: '2.5' });
  assert.equal(r.ok, true);
  assert.equal(r.data.vpp, 2.5);
  assert.equal(r.data.offset, null);
  assert.equal(r.data.adc_min, null);
});

test('parseReading：異常 JSON 與非物件', () => {
  assert.equal(parseReading('not json').ok, false);
  assert.equal(parseReading('[1,2]').ok, false);
  assert.equal(parseReading('42').ok, false);
  assert.equal(parseReading(null).ok, false);
  assert.equal(parseReading({}).ok, false);
  assert.equal(parseReading({ other: 1 }).ok, false);
});

test('parseReading：NaN / Infinity / 非數字被忽略', () => {
  const r = parseReading({ vpp: NaN, offset: Infinity, adc_min: 'abc', adc_max: 100 });
  assert.equal(r.ok, true); // adc_max 有效
  assert.equal(r.data.vpp, null);
  assert.equal(r.data.offset, null);
  assert.equal(r.data.adc_min, null);
  assert.equal(r.data.adc_max, 100);
  assert.ok(r.warnings.length >= 3);

  assert.equal(parseReading({ vpp: NaN }).ok, false);
});

test('parseReading：adc clamp 到 0-4095 並四捨五入', () => {
  const r = parseReading({ adc_min: -50, adc_max: 9999.6 });
  assert.equal(r.ok, true);
  assert.equal(r.data.adc_min, 0);
  assert.equal(r.data.adc_max, 4095);
  assert.ok(r.warnings.length >= 2);
});

test('parseReading：adc_min > adc_max 自動互換', () => {
  const r = parseReading({ adc_min: 3000, adc_max: 1000 });
  assert.equal(r.ok, true);
  assert.equal(r.data.adc_min, 1000);
  assert.equal(r.data.adc_max, 3000);
  assert.ok(r.warnings.some((w) => w.includes('互換')));
});

test('parseReading：vpp 負值 clamp 到 0', () => {
  const r = parseReading({ vpp: -1 });
  assert.equal(r.data.vpp, 0);
});

test('clamp', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-1, 0, 10), 0);
  assert.equal(clamp(99, 0, 10), 10);
  assert.equal(clamp(NaN, 0, 10), 0);
});

test('validateBrokerUrl / validateTopic', () => {
  assert.equal(validateBrokerUrl('wss://broker.emqx.io:8084/mqtt').ok, true);
  assert.equal(validateBrokerUrl('ws://localhost:8083/mqtt').ok, true);
  assert.equal(validateBrokerUrl('mqtt://broker.emqx.io:1883').ok, false);
  assert.equal(validateBrokerUrl('').ok, false);
  assert.equal(validateBrokerUrl('not a url').ok, false);

  assert.equal(validateTopic('iot/electrostatic/field').ok, true);
  assert.equal(validateTopic('').ok, false);
  assert.equal(validateTopic('a b').ok, false);
  assert.equal(validateTopic('iot/#').ok, false);
});

test('computeStats', () => {
  const stats = computeStats([
    { vpp: 1 }, { vpp: 2 }, { vpp: 3 }, { vpp: null }, null
  ]);
  assert.equal(stats.count, 5);
  assert.equal(stats.vppCount, 3);
  assert.equal(stats.vppAvg, 2);
  assert.equal(stats.vppMax, 3);

  const empty = computeStats([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.vppAvg, null);
  assert.equal(empty.vppMax, null);
});

test('readingsToCsv', () => {
  const csv = readingsToCsv([
    { timestamp: '2026-01-01T00:00:00.000Z', vpp: 1.23, offset: 1.65, adc_min: 1200, adc_max: 2700 },
    { timestamp: new Date('2026-01-01T00:00:01.000Z'), vpp: null, offset: null, adc_min: null, adc_max: null }
  ]);
  assert.equal(
    csv,
    'timestamp,vpp,offset,adc_min,adc_max\n' +
    '2026-01-01T00:00:00.000Z,1.23,1.65,1200,2700\n' +
    '2026-01-01T00:00:01.000Z,,,,\n'
  );
  assert.equal(readingsToCsv([]), 'timestamp,vpp,offset,adc_min,adc_max\n');
});

test('isStale', () => {
  assert.equal(isStale(1000, 7000, 5000), true);
  assert.equal(isStale(1000, 6000, 5000), false);
  assert.equal(isStale(null, 7000, 5000), false);
});

test('simulateReading：格式與範圍合理', () => {
  for (const t of [0, 1000, 123456, Date.now()]) {
    const r = simulateReading(t);
    const parsed = parseReading(r);
    assert.equal(parsed.ok, true);
    assert.ok(r.vpp > 0 && r.vpp < 3.3);
    assert.ok(r.adc_min >= 0 && r.adc_max <= 4095);
    assert.ok(r.adc_min <= r.adc_max);
  }
});
