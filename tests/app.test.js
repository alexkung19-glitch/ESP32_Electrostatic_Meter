'use strict';

// 用 Node 內建 test runner：node --test
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  clamp,
  offsetToKv,
  isWithinCalibration,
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
  assert.equal(r.data.vpp, 1.23);
  assert.equal(r.data.offset, 1.65);
  assert.equal(r.data.adc_min, 1200);
  assert.equal(r.data.adc_max, 2700);
  // 無 output_kv 時由 offset 換算：1.2727*1.65-0.1071
  assert.ok(Math.abs(r.data.output_kv - 1.992855) < 1e-9);
  assert.equal(r.data.calibrationInRange, true);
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

test('parseReading：vpp 超出合理範圍忽略該欄位（不 clamp 成假值）', () => {
  const neg = parseReading({ vpp: -1, offset: 1.65 });
  assert.equal(neg.data.vpp, null);
  assert.ok(neg.warnings.some((w) => w.includes('vpp')));

  const huge = parseReading({ vpp: 9999, offset: 9999, output_kv: 9999, adc_max: 100 });
  assert.equal(huge.data.vpp, null);
  assert.equal(huge.data.offset, null);
  assert.equal(huge.data.output_kv, null); // offset 無效，無法換算
  assert.equal(huge.data.adc_max, 100);

  // output_kv 異常大值被忽略後，改由有效 offset 換算
  const fallback = parseReading({ offset: 1.51, output_kv: 9999 });
  assert.ok(Math.abs(fallback.data.output_kv - 1.815) < 0.001);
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
  assert.equal(validateBrokerUrl('wss://user:pass@broker.example.com/mqtt').ok, false);
  assert.equal(validateBrokerUrl('').ok, false);
  assert.equal(validateBrokerUrl('not a url').ok, false);

  assert.equal(validateTopic('iot/electrostatic/field').ok, true);
  assert.equal(validateTopic('').ok, false);
  assert.equal(validateTopic('a b').ok, false);
  assert.equal(validateTopic('iot/#').ok, false);
  assert.equal(validateTopic('iot/+/field').ok, false);
  assert.equal(validateTopic('iot/\u0001field').ok, false);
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
  assert.equal(empty.outputKvAvg, null);
  assert.equal(empty.outputKvMax, null);
});

test('computeStats：kV 平均/最大', () => {
  const stats = computeStats([
    { output_kv: 1.5 }, { output_kv: 2.5 }, { output_kv: null }, null
  ]);
  assert.equal(stats.outputKvCount, 2);
  assert.equal(stats.outputKvAvg, 2);
  assert.equal(stats.outputKvMax, 2.5);
});

test('readingsToCsv', () => {
  const csv = readingsToCsv([
    { timestamp: '2026-01-01T00:00:00.000Z', vpp: 1.23, offset: 1.65, output_kv: 1.993, adc_min: 1200, adc_max: 2700 },
    { timestamp: new Date('2026-01-01T00:00:01.000Z'), vpp: null, offset: null, output_kv: null, adc_min: null, adc_max: null }
  ]);
  assert.equal(
    csv,
    'timestamp,vpp,offset,output_kv,adc_min,adc_max\n' +
    '2026-01-01T00:00:00.000Z,1.23,1.65,1.993,1200,2700\n' +
    '2026-01-01T00:00:01.000Z,,,,,\n'
  );
  assert.equal(readingsToCsv([]), 'timestamp,vpp,offset,output_kv,adc_min,adc_max\n');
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

test('offsetToKv：已知校正點', () => {
  // output_kv = 1.2727 * offset - 0.1071
  assert.ok(Math.abs(offsetToKv(1.51) - 1.815) < 0.001);
  assert.ok(Math.abs(offsetToKv(2.51) - 3.087) < 0.001);
  assert.ok(Math.abs(offsetToKv(0.91) - 1.051) < 0.001);
  assert.ok(Math.abs(offsetToKv('1.51') - 1.815) < 0.001); // 數字字串
});

test('offsetToKv：無效輸入回傳 null，超出範圍仍回傳外推值', () => {
  assert.equal(offsetToKv(NaN), null);
  assert.equal(offsetToKv(Infinity), null);
  assert.equal(offsetToKv('abc'), null);
  assert.equal(offsetToKv(null), null);
  assert.equal(offsetToKv(undefined), null);
  assert.equal(offsetToKv({}), null);
  // 外推不 clamp
  assert.ok(Math.abs(offsetToKv(3.3) - (1.2727 * 3.3 - 0.1071)) < 1e-9);
  assert.ok(offsetToKv(0) < 0);
});

test('offsetToKv / isWithinCalibration：自訂校正係數', () => {
  const cal = {
    slopeKvPerV: 2, interceptKv: 0.5,
    validOffsetMinV: 1, validOffsetMaxV: 2, rSquared: 1, rmseKv: 0
  };
  assert.equal(offsetToKv(1.5, cal), 3.5);
  assert.equal(isWithinCalibration(1.5, cal), true);
  assert.equal(isWithinCalibration(2.5, cal), false);
  assert.equal(offsetToKv(1.5, { slopeKvPerV: 'x' }), null);
});

test('isWithinCalibration：邊界含端點', () => {
  assert.equal(isWithinCalibration(0.91), true);
  assert.equal(isWithinCalibration(2.51), true);
  assert.equal(isWithinCalibration(1.65), true);
  assert.equal(isWithinCalibration(0.909), false);
  assert.equal(isWithinCalibration(2.511), false);
  assert.equal(isWithinCalibration(0), false);
  assert.equal(isWithinCalibration(NaN), false);
  assert.equal(isWithinCalibration(null), false);
});

test('parseReading：採用 payload 的 output_kv', () => {
  const r = parseReading({ offset: 1.65, output_kv: 2.5 });
  assert.equal(r.ok, true);
  assert.equal(r.data.output_kv, 2.5); // 不被換算值覆蓋
  assert.equal(r.data.calibrationInRange, true);

  const onlyKv = parseReading({ output_kv: 1.8 });
  assert.equal(onlyKv.ok, true);
  assert.equal(onlyKv.data.output_kv, 1.8);
  assert.equal(onlyKv.data.calibrationInRange, false); // 無 offset 無法判斷
});

test('parseReading：無 output_kv 時由 offset 自動換算', () => {
  const r = parseReading({ offset: 1.51 });
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.data.output_kv - 1.815) < 0.001);
  assert.equal(r.data.calibrationInRange, true);

  // 超出校正範圍：值照常換算（外推），旗標為 false
  const out = parseReading({ offset: 3.0 });
  assert.ok(Math.abs(out.data.output_kv - (1.2727 * 3.0 - 0.1071)) < 1e-9);
  assert.equal(out.data.calibrationInRange, false);

  // output_kv 無效時退回換算
  const bad = parseReading({ offset: 1.51, output_kv: 'abc' });
  assert.ok(Math.abs(bad.data.output_kv - 1.815) < 0.001);
  assert.ok(bad.warnings.some((w) => w.includes('output_kv')));

  // 兩者都沒有
  const none = parseReading({ vpp: 1.0 });
  assert.equal(none.data.output_kv, null);
  assert.equal(none.data.calibrationInRange, false);
});

test('config.js calibration 與預設係數一致', () => {
  const config = require('../assets/js/config.js');
  const { DEFAULT_CALIBRATION } = require('../assets/js/app.js');
  assert.deepEqual(config.calibration, DEFAULT_CALIBRATION);
});

test('readingsToCsv：跳脫與公式注入防護', () => {
  const csv = readingsToCsv([
    { timestamp: '=2+5', vpp: 1, offset: -1.5, output_kv: null, adc_min: null, adc_max: null },
    { timestamp: 'a,"b"', vpp: null, offset: null, output_kv: null, adc_min: null, adc_max: null }
  ]);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines[1], "'=2+5,1,-1.5,,,"); // 字串公式加前綴；負數照常
  assert.equal(lines[2], '"a,""b""",,,,,');
});
