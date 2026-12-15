/**
 * ESP32 靜電計前端邏輯
 *
 * 資料格式（與原版相容，韌體 publish 的 JSON）：
 *   { "vpp": 1.23, "offset": 1.65, "output_kv": 1.995,
 *     "adc_min": 1200, "adc_max": 2700 }
 * output_kv 可由韌體直接提供；缺漏時網頁以校正公式
 * output_kv = 1.2727 * offset - 0.1071 換算（係數見 config.js）。
 * 欄位可缺漏（缺漏顯示為 --），但至少要有一個有效欄位。
 *
 * 純函式（parseReading / clamp / computeStats / readingsToCsv 等）
 * 不依賴 DOM，可在 Node 用 require() 載入測試；瀏覽器端則掛在
 * window.ESP32_AFG 上，DOM 邏輯只在有 document 時才啟動。
 */
(function (root) {
  'use strict';

  var ADC_MAX = 4095; // 12-bit
  var VPP_MIN = 0;
  var VPP_MAX = 50; // 合理上限，避免異常值把圖表拉爆
  var OFFSET_MIN = -50;
  var OFFSET_MAX = 50;
  var OUTPUT_KV_MIN = -100;
  var OUTPUT_KV_MAX = 100;

  // 預設校正係數，與 assets/js/config.js 的 calibration 相同；
  // 來源：13 筆 TL071a 數據迴歸（thesis/docs/calibration-analysis.md）。
  // 瀏覽器端會以 config.js 的值覆寫；Node 測試未載入 config 時用此預設。
  var DEFAULT_CALIBRATION = {
    slopeKvPerV: 1.2727,
    interceptKv: -0.1071,
    validOffsetMinV: 0.91,
    validOffsetMaxV: 2.51,
    rSquared: 0.9127,
    rmseKv: 0.183
  };

  /* ---------------- 純函式 ---------------- */

  function clamp(value, min, max) {
    var n = Number(value);
    if (!Number.isFinite(n)) return min;
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  // 數字或數字字串 -> 有限數字；其餘（NaN、Infinity、null、物件…）-> null
  function toFiniteNumber(value) {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
      var n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  // 校正物件正規化：未提供時用預設值；欄位無效或範圍顛倒時回傳 null
  function normalizeCalibration(calibration) {
    var c = calibration === undefined || calibration === null
      ? DEFAULT_CALIBRATION : calibration;
    if (typeof c !== 'object') return null;
    var normalized = {
      slopeKvPerV: toFiniteNumber(c.slopeKvPerV),
      interceptKv: toFiniteNumber(c.interceptKv),
      validOffsetMinV: toFiniteNumber(c.validOffsetMinV),
      validOffsetMaxV: toFiniteNumber(c.validOffsetMaxV),
      rSquared: toFiniteNumber(c.rSquared),
      rmseKv: toFiniteNumber(c.rmseKv)
    };
    if (normalized.slopeKvPerV === null || normalized.interceptKv === null ||
        normalized.validOffsetMinV === null || normalized.validOffsetMaxV === null ||
        normalized.validOffsetMinV > normalized.validOffsetMaxV) {
      return null;
    }
    return normalized;
  }

  /**
   * Offset (V) 換算靜電輸出 (kV)：output_kv = slope * offset + intercept。
   * 不 clamp：超出校正範圍仍回傳外推值，由 isWithinCalibration 標示。
   * 無效輸入（NaN / 非數字 / 校正係數無效）回傳 null。
   */
  function offsetToKv(offsetV, calibration) {
    var offset = toFiniteNumber(offsetV);
    var c = normalizeCalibration(calibration);
    if (offset === null || c === null) return null;
    return c.slopeKvPerV * offset + c.interceptKv;
  }

  /** offset 是否落在校正數據支持的範圍內（含邊界）；無效輸入為 false */
  function isWithinCalibration(offsetV, calibration) {
    var offset = toFiniteNumber(offsetV);
    var c = normalizeCalibration(calibration);
    if (offset === null || c === null) return false;
    return offset >= c.validOffsetMinV && offset <= c.validOffsetMaxV;
  }

  /**
   * 解析並驗證一筆資料。
   * @param {string|object} payload MQTT 訊息字串或已解析的物件
   * @param {object} [calibration] 校正係數（見 config.js）；未提供時用預設值
   * @returns {{ok:true, data:{vpp:?number, offset:?number, output_kv:?number,
   *           calibrationInRange:boolean, adc_min:?number, adc_max:?number}, warnings:string[]}
   *          | {ok:false, error:string, warnings:string[]}}
   */
  function parseReading(payload, calibration) {
    var warnings = [];
    var raw = payload;

    if (typeof payload === 'string') {
      try {
        raw = JSON.parse(payload);
      } catch (e) {
        return { ok: false, error: 'JSON 解析失敗：' + e.message, warnings: warnings };
      }
    }

    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: '資料不是 JSON 物件', warnings: warnings };
    }

    var data = {
      vpp: null, offset: null, output_kv: null,
      calibrationInRange: false, adc_min: null, adc_max: null
    };

    if (raw.vpp !== undefined) {
      var vpp = toFiniteNumber(raw.vpp);
      if (vpp === null) {
        warnings.push('vpp 不是有效數字，已忽略');
      } else if (vpp < VPP_MIN || vpp > VPP_MAX) {
        // 超出合理範圍視為異常資料：忽略該欄位，不 clamp 成看似真實的假值
        warnings.push('vpp 超出合理範圍（' + VPP_MIN + '-' + VPP_MAX + ' V），已忽略');
      } else {
        data.vpp = vpp;
      }
    }

    if (raw.offset !== undefined) {
      var offset = toFiniteNumber(raw.offset);
      if (offset === null) {
        warnings.push('offset 不是有效數字，已忽略');
      } else if (offset < OFFSET_MIN || offset > OFFSET_MAX) {
        warnings.push('offset 超出合理範圍（' + OFFSET_MIN + '-' + OFFSET_MAX + ' V），已忽略');
      } else {
        data.offset = offset;
      }
    }

    // output_kv：payload 有有效值就採用，否則由 offset 以校正公式換算
    if (raw.output_kv !== undefined) {
      var outputKv = toFiniteNumber(raw.output_kv);
      if (outputKv === null) {
        warnings.push('output_kv 不是有效數字，已忽略');
      } else if (outputKv < OUTPUT_KV_MIN || outputKv > OUTPUT_KV_MAX) {
        warnings.push('output_kv 超出合理範圍，已忽略（改由 offset 換算）');
      } else {
        data.output_kv = outputKv;
      }
    }
    if (data.output_kv === null && data.offset !== null) {
      data.output_kv = offsetToKv(data.offset, calibration);
    }
    data.calibrationInRange = isWithinCalibration(data.offset, calibration);

    ['adc_min', 'adc_max'].forEach(function (key) {
      if (raw[key] === undefined) return;
      var v = toFiniteNumber(raw[key]);
      if (v === null) {
        warnings.push(key + ' 不是有效數字，已忽略');
        return;
      }
      var rounded = Math.round(v);
      data[key] = clamp(rounded, 0, ADC_MAX);
      if (data[key] !== rounded) {
        warnings.push(key + ' 超出 0-' + ADC_MAX + '，已修正為 ' + data[key]);
      }
    });

    if (data.adc_min !== null && data.adc_max !== null && data.adc_min > data.adc_max) {
      var tmp = data.adc_min;
      data.adc_min = data.adc_max;
      data.adc_max = tmp;
      warnings.push('adc_min 大於 adc_max，已互換');
    }

    if (data.vpp === null && data.offset === null && data.output_kv === null &&
        data.adc_min === null && data.adc_max === null) {
      return { ok: false, error: '資料中沒有任何有效欄位（vpp / offset / output_kv / adc_min / adc_max）', warnings: warnings };
    }

    return { ok: true, data: data, warnings: warnings };
  }

  function validateBrokerUrl(url) {
    var value = typeof url === 'string' ? url.trim() : '';
    if (!value) return { ok: false, error: 'Broker URL 不可空白' };
    var parsed;
    try {
      parsed = new URL(value);
    } catch (e) {
      return { ok: false, error: 'Broker URL 格式不正確' };
    }
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return { ok: false, error: 'Broker URL 必須以 ws:// 或 wss:// 開頭（瀏覽器只能用 WebSocket）' };
    }
    if (parsed.username || parsed.password) {
      // 設定會存進 localStorage，避免把帳密明文留在瀏覽器
      return { ok: false, error: 'Broker URL 不可包含帳號密碼（設定會存入瀏覽器）' };
    }
    return { ok: true, value: value };
  }

  function validateTopic(topic) {
    var value = typeof topic === 'string' ? topic.trim() : '';
    if (!value) return { ok: false, error: 'Topic 不可空白' };
    if (value.length > 256) return { ok: false, error: 'Topic 太長（上限 256 字元）' };
    if (/[\s#+\u0000-\u001f\u007f]/.test(value)) return { ok: false, error: 'Topic 不可包含空白、控制字元或 # / + 萬用字元' };
    return { ok: true, value: value };
  }

  /** readings: [{timestamp, vpp, offset, output_kv, adc_min, adc_max}, ...] */
  function computeStats(readings) {
    var list = Array.isArray(readings) ? readings : [];
    function valuesOf(key) {
      return list
        .map(function (r) { return r ? toFiniteNumber(r[key]) : null; })
        .filter(function (v) { return v !== null; });
    }
    function avg(values) {
      return values.length
        ? values.reduce(function (a, b) { return a + b; }, 0) / values.length
        : null;
    }
    var vppValues = valuesOf('vpp');
    var kvValues = valuesOf('output_kv');
    return {
      count: list.length,
      vppCount: vppValues.length,
      vppAvg: avg(vppValues),
      vppMax: vppValues.length ? Math.max.apply(null, vppValues) : null,
      outputKvCount: kvValues.length,
      outputKvAvg: avg(kvValues),
      outputKvMax: kvValues.length ? Math.max.apply(null, kvValues) : null
    };
  }

  function csvCell(value) {
    if (value === null || value === undefined) return '';
    var s = String(value);
    // 防 CSV 公式注入：字串欄位以 = + - @ 或 tab/CR 開頭時加前綴單引號，
    // 避免試算表軟體把外部資料當公式執行（數字型別不處理，負數照常輸出）
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function readingsToCsv(readings) {
    var list = Array.isArray(readings) ? readings : [];
    var lines = ['timestamp,vpp,offset,output_kv,adc_min,adc_max'];
    list.forEach(function (r) {
      if (!r) return;
      var ts = r.timestamp instanceof Date ? r.timestamp.toISOString() : r.timestamp;
      lines.push([ts, r.vpp, r.offset, r.output_kv, r.adc_min, r.adc_max].map(csvCell).join(','));
    });
    return lines.join('\n') + '\n';
  }

  function isStale(lastReceivedAtMs, nowMs, staleAfterMs) {
    if (!Number.isFinite(lastReceivedAtMs) || lastReceivedAtMs === null) return false;
    return (nowMs - lastReceivedAtMs) > staleAfterMs;
  }

  /**
   * 示範模式的模擬資料：offset 緩慢漂移、vpp 週期變化，
   * adc_min/adc_max 由 offset ± vpp/2 以 3.3V/4095 換算，格式與真實韌體一致。
   */
  function simulateReading(nowMs) {
    var t = (Number.isFinite(nowMs) ? nowMs : Date.now()) / 1000;
    var offset = 1.65 + 0.15 * Math.sin(t / 7);
    var vpp = 1.2 + 0.7 * (0.5 + 0.5 * Math.sin(t / 3.1)) + 0.05 * Math.sin(t * 2.3);
    var toAdc = function (volts) { return Math.round(clamp(volts / 3.3 * ADC_MAX, 0, ADC_MAX)); };
    var roundedOffset = Math.round(offset * 1000) / 1000;
    return {
      vpp: Math.round(vpp * 1000) / 1000,
      offset: roundedOffset,
      // 與韌體一致附上換算值；即使拿掉，parseReading 也會由 offset 換算
      output_kv: Math.round(offsetToKv(roundedOffset) * 1000) / 1000,
      adc_min: toAdc(offset - vpp / 2),
      adc_max: toAdc(offset + vpp / 2)
    };
  }

  var api = {
    ADC_MAX: ADC_MAX,
    DEFAULT_CALIBRATION: DEFAULT_CALIBRATION,
    clamp: clamp,
    toFiniteNumber: toFiniteNumber,
    offsetToKv: offsetToKv,
    isWithinCalibration: isWithinCalibration,
    parseReading: parseReading,
    validateBrokerUrl: validateBrokerUrl,
    validateTopic: validateTopic,
    computeStats: computeStats,
    readingsToCsv: readingsToCsv,
    isStale: isStale,
    simulateReading: simulateReading
  };

  root.ESP32_AFG = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  /* ---------------- 瀏覽器 UI ---------------- */

  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  var defaults = root.ESP32_AFG_CONFIG || {};
  var config = {
    brokerUrl: defaults.brokerUrl || 'wss://broker.emqx.io:8084/mqtt',
    topic: defaults.topic || 'iot/electrostatic/field',
    clientIdPrefix: defaults.clientIdPrefix || 'web-afg-viewer-',
    reconnectPeriodMs: defaults.reconnectPeriodMs || 3000,
    staleAfterMs: defaults.staleAfterMs || 5000,
    historyLimit: defaults.historyLimit || 300,
    demoIntervalMs: defaults.demoIntervalMs || 500,
    storageKey: defaults.storageKey || 'esp32-afg-monitor-settings',
    calibration: normalizeCalibration(defaults.calibration) || DEFAULT_CALIBRATION
  };

  function $(id) { return document.getElementById(id); }

  var els = {};
  var client = null;
  var demoTimer = null;
  var history = [];
  var lastReceivedAt = null;
  var connectedSince = null;
  var packetCount = 0;
  var monitoring = false; // 是否處於連線/示範中（手動斷線後不顯示逾時警告）

  function loadSettings() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(config.storageKey) || 'null');
      if (saved && typeof saved === 'object') {
        if (validateBrokerUrl(saved.brokerUrl).ok) config.brokerUrl = saved.brokerUrl.trim();
        if (validateTopic(saved.topic).ok) config.topic = saved.topic.trim();
      }
    } catch (e) { /* localStorage 不可用時用預設值 */ }
  }

  function saveSettings() {
    try {
      window.localStorage.setItem(config.storageKey, JSON.stringify({
        brokerUrl: config.brokerUrl,
        topic: config.topic
      }));
    } catch (e) { /* 忽略：例如無痕模式 */ }
  }

  function showError(message) {
    if (!els.error) return;
    if (message) {
      els.error.textContent = message;
      els.error.hidden = false;
    } else {
      els.error.textContent = '';
      els.error.hidden = true;
    }
  }

  function setStatus(kind, text) {
    els.statusBadge.className = 'status-badge' + (kind ? ' ' + kind : '');
    els.statusText.textContent = text;
  }

  function fmt(value, digits) {
    return value === null || value === undefined ? '--' : Number(value).toFixed(digits);
  }

  function renderStats() {
    var stats = computeStats(history);
    els.statCount.textContent = String(packetCount);
    els.statVppAvg.textContent = fmt(stats.vppAvg, 2);
    els.statVppMax.textContent = fmt(stats.vppMax, 2);
    if (els.kvStats) {
      els.kvStats.textContent =
        '平均 ' + fmt(stats.outputKvAvg, 2) + ' kV · 最大 ' +
        fmt(stats.outputKvMax, 2) + ' kV';
    }
  }

  function renderReading(data) {
    els.vpp.textContent = fmt(data.vpp, 2);
    els.offset.textContent = fmt(data.offset, 2);

    // 靜電輸出 kV：值照常顯示；offset 超出校正範圍時標示外推警告
    if (els.outputKv) els.outputKv.textContent = fmt(data.output_kv, 2);
    var extrapolated = data.offset !== null && data.output_kv !== null &&
      !data.calibrationInRange;
    if (els.calibrationWarning) els.calibrationWarning.hidden = !extrapolated;
    if (els.cardKv) els.cardKv.classList.toggle('out-of-range', extrapolated);

    if (data.adc_min !== null && data.adc_max !== null) {
      els.adcRange.textContent = data.adc_min + ' - ' + data.adc_max;
      var left = clamp(data.adc_min / ADC_MAX * 100, 0, 100);
      var width = clamp((data.adc_max - data.adc_min) / ADC_MAX * 100, 0, 100 - left);
      els.adcBar.style.left = left + '%';
      els.adcBar.style.width = Math.max(width, data.adc_max > data.adc_min ? 1 : 0) + '%';
    } else {
      els.adcRange.textContent = '-- - --';
      els.adcBar.style.left = '0%';
      els.adcBar.style.width = '0%';
    }

    els.lastUpdate.textContent =
      new Date(lastReceivedAt).toLocaleTimeString('zh-TW', { hour12: false });

    document.querySelectorAll('.card').forEach(function (card) {
      card.classList.add('flash');
      window.setTimeout(function () { card.classList.remove('flash'); }, 200);
    });
  }

  function drawChart() {
    var canvas = els.chart;
    if (!canvas || !canvas.getContext) return;
    var dpr = window.devicePixelRatio || 1;
    var cssWidth = canvas.clientWidth || 560;
    var cssHeight = canvas.clientHeight || 180;
    if (canvas.width !== cssWidth * dpr || canvas.height !== cssHeight * dpr) {
      canvas.width = cssWidth * dpr;
      canvas.height = cssHeight * dpr;
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    var pad = { left: 38, right: 10, top: 12, bottom: 20 };
    var plotW = cssWidth - pad.left - pad.right;
    var plotH = cssHeight - pad.top - pad.bottom;

    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#9ca3af';
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1;

    if (history.length < 2) {
      ctx.fillText('尚無足夠資料（連線或開啟示範模式後顯示趨勢）', pad.left, pad.top + 16);
      return;
    }

    var values = [];
    history.forEach(function (r) {
      if (r.vpp !== null) values.push(r.vpp);
      if (r.offset !== null) values.push(r.offset);
    });
    if (!values.length) {
      ctx.fillText('尚無 Vpp / Offset 資料', pad.left, pad.top + 16);
      return;
    }
    var min = Math.min.apply(null, values.concat([0]));
    var max = Math.max.apply(null, values);
    if (max - min < 0.1) { max += 0.05; min -= 0.05; }

    // 格線與 Y 軸標籤
    for (var i = 0; i <= 4; i++) {
      var v = min + (max - min) * i / 4;
      var y = pad.top + plotH - plotH * i / 4;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillText(v.toFixed(1), 6, y + 4);
    }
    ctx.fillText('V', 6, pad.top - 2);

    function series(key, color) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      var started = false;
      history.forEach(function (r, idx) {
        if (r[key] === null || r[key] === undefined) { started = false; return; }
        var x = pad.left + plotW * idx / (history.length - 1);
        var y = pad.top + plotH - (r[key] - min) / (max - min) * plotH;
        if (!started) { ctx.moveTo(x, y); started = true; } else { ctx.lineTo(x, y); }
      });
      ctx.stroke();
    }

    series('vpp', '#2563eb');
    series('offset', '#059669');

    // 圖例
    ctx.fillStyle = '#2563eb';
    ctx.fillText('— Vpp', pad.left + 4, cssHeight - 6);
    ctx.fillStyle = '#059669';
    ctx.fillText('— Offset', pad.left + 56, cssHeight - 6);
  }

  function handleReading(payload) {
    var result = parseReading(payload, config.calibration);
    if (!result.ok) {
      showError('收到無法解析的資料：' + result.error);
      return;
    }
    if (result.warnings.length) {
      showError('資料警告：' + result.warnings.join('；'));
    } else {
      showError('');
    }

    lastReceivedAt = Date.now();
    packetCount += 1;
    history.push({
      timestamp: new Date(lastReceivedAt).toISOString(),
      vpp: result.data.vpp,
      offset: result.data.offset,
      output_kv: result.data.output_kv,
      calibrationInRange: result.data.calibrationInRange,
      adc_min: result.data.adc_min,
      adc_max: result.data.adc_max
    });
    if (history.length > config.historyLimit) {
      history.splice(0, history.length - config.historyLimit);
    }

    renderReading(result.data);
    renderStats();
    drawChart();
    updateStaleWarning();
  }

  function updateStaleWarning() {
    var now = Date.now();
    var stale = false;
    if (!monitoring) {
      if (els.staleWarning) els.staleWarning.hidden = true;
      return;
    }
    if (lastReceivedAt !== null) {
      stale = isStale(lastReceivedAt, now, config.staleAfterMs);
    } else if (connectedSince !== null) {
      stale = isStale(connectedSince, now, config.staleAfterMs);
    }
    if (els.staleWarning) {
      els.staleWarning.hidden = !stale;
      if (stale) {
        els.staleWarning.textContent =
          '警告：已超過 ' + Math.round(config.staleAfterMs / 1000) +
          ' 秒未收到新資料，請檢查 ESP32 是否開機、Wi-Fi 與 topic 是否正確。';
      }
    }
  }

  function readSettingsFromInputs() {
    var broker = validateBrokerUrl(els.brokerInput.value);
    if (!broker.ok) { showError(broker.error); return false; }
    var topic = validateTopic(els.topicInput.value);
    if (!topic.ok) { showError(topic.error); return false; }
    config.brokerUrl = broker.value;
    config.topic = topic.value;
    els.topicDisplay.textContent = config.topic;
    saveSettings();
    showError('');
    return true;
  }

  function disconnect() {
    if (client) {
      var old = client;
      client = null;
      old.end(true);
    }
    connectedSince = null;
    monitoring = false;
  }

  // 切換資料來源（真實連線 / 示範模式 / 新 topic）時清空歷史，
  // 避免示範資料與真實量測混在同一份統計與 CSV 匯出中
  function resetHistory() {
    history = [];
    packetCount = 0;
    lastReceivedAt = null;
    renderStats();
    drawChart();
  }

  function connect() {
    if (!readSettingsFromInputs()) return;
    stopDemo();
    if (typeof root.mqtt === 'undefined') {
      showError('MQTT.js 函式庫載入失敗，請檢查網路後重新整理頁面。');
      setStatus('disconnected', '函式庫未載入');
      return;
    }
    disconnect();
    resetHistory();
    monitoring = true;
    setStatus('', '連線中...');
    showError('');

    var current = root.mqtt.connect(config.brokerUrl, {
      clientId: config.clientIdPrefix + Date.now().toString(16) + '-' +
        Math.random().toString(16).substring(2, 10),
      clean: true,
      reconnectPeriod: config.reconnectPeriodMs
    });
    client = current;

    current.on('connect', function () {
      if (client !== current) return;
      connectedSince = Date.now();
      setStatus('connected', '已連線');
      current.subscribe(config.topic, function (err) {
        if (err) showError('訂閱失敗：' + (err.message || err));
      });
      updateStaleWarning();
    });
    current.on('reconnect', function () {
      if (client === current) setStatus('', '重新連線中...');
    });
    current.on('offline', function () {
      if (client === current) setStatus('disconnected', '已斷線');
    });
    current.on('close', function () {
      if (client === current) setStatus('disconnected', '已斷線');
    });
    current.on('error', function (err) {
      if (client !== current) return;
      showError('MQTT 錯誤：' + (err && err.message ? err.message : err));
      setStatus('disconnected', '連線錯誤');
    });
    current.on('message', function (topic, message) {
      if (client === current) handleReading(message.toString());
    });
  }

  function startDemo() {
    disconnect();
    resetHistory();
    monitoring = true;
    setStatus('connected', '示範模式');
    connectedSince = Date.now();
    showError('');
    els.demoButton.textContent = '停止示範';
    els.demoButton.setAttribute('aria-pressed', 'true');
    handleReading(simulateReading(Date.now()));
    demoTimer = window.setInterval(function () {
      handleReading(simulateReading(Date.now()));
    }, config.demoIntervalMs);
  }

  function stopDemo() {
    if (demoTimer !== null) {
      window.clearInterval(demoTimer);
      demoTimer = null;
    }
    if (els.demoButton) {
      els.demoButton.textContent = '示範模式';
      els.demoButton.setAttribute('aria-pressed', 'false');
    }
  }

  function exportCsv() {
    if (!history.length) {
      showError('尚無資料可匯出，請先連線或開啟示範模式。');
      return;
    }
    var blob = new Blob([readingsToCsv(history)], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'esp32-electrostatic-meter-' +
      new Date().toISOString().replace(/[:.]/g, '-') + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function init() {
    els.vpp = $('vpp');
    els.offset = $('offset');
    els.outputKv = $('output-kv');
    els.cardKv = $('card-kv');
    els.calibrationWarning = $('calibration-warning');
    els.calibrationNote = $('calibration-note');
    els.kvStats = $('kv-stats');
    els.chart = $('chart');
    els.statusBadge = $('status-badge');
    els.statusText = $('status-text');
    els.adcRange = $('adc-range');
    els.adcBar = $('adc-bar');
    els.lastUpdate = $('last-update');
    els.brokerInput = $('broker-input');
    els.topicInput = $('topic-input');
    els.topicDisplay = $('topic-display');
    els.demoButton = $('demo-button');
    els.error = $('error-message');
    els.staleWarning = $('stale-warning');
    els.statCount = $('stat-count');
    els.statVppAvg = $('stat-vpp-avg');
    els.statVppMax = $('stat-vpp-max');

    loadSettings();
    if (els.calibrationNote) {
      var c = config.calibration;
      els.calibrationNote.textContent =
        '換算公式：output (kV) = ' + c.slopeKvPerV + ' × Offset (V) ' +
        (c.interceptKv < 0 ? '− ' + Math.abs(c.interceptKv) : '+ ' + c.interceptKv) +
        '（13 筆校正，R² = ' + c.rSquared + '，RMSE ≈ ' + c.rmseKv + ' kV；' +
        '有效範圍 Offset ' + c.validOffsetMinV + '–' + c.validOffsetMaxV + ' V）';
    }
    els.brokerInput.value = config.brokerUrl;
    els.topicInput.value = config.topic;
    els.topicDisplay.textContent = config.topic;

    $('connect-button').addEventListener('click', connect);
    $('disconnect-button').addEventListener('click', function () {
      stopDemo();
      disconnect();
      setStatus('disconnected', '已斷線');
      updateStaleWarning();
    });
    els.demoButton.addEventListener('click', function () {
      if (demoTimer !== null) {
        stopDemo();
        connectedSince = null;
        monitoring = false;
        setStatus('disconnected', '已停止示範');
        updateStaleWarning();
      } else {
        startDemo();
      }
    });
    $('export-button').addEventListener('click', exportCsv);

    window.addEventListener('resize', drawChart);
    window.setInterval(updateStaleWarning, 1000);

    renderStats();
    drawChart();
    connect(); // 與原版相同：開啟頁面就自動連線
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
