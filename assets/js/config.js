/**
 * ESP32 靜電計預設設定
 *
 * 直接修改這裡的預設值即可；使用者在網頁上改的 broker / topic
 * 會存在瀏覽器 localStorage，優先於這裡的預設值。
 * 注意：這是公開的靜態檔案，不要把任何密碼或 token 寫進來。
 */
(function (root) {
  'use strict';

  var config = {
    // MQTT over WebSocket（瀏覽器用）。一般版韌體走 TCP 1883、論文版 1016d 走 TLS 8883。
    brokerUrl: 'wss://broker.emqx.io:8084/mqtt',
    topic: 'iot/electrostatic/field',
    clientIdPrefix: 'web-afg-viewer-',
    reconnectPeriodMs: 3000,

    // 超過這麼久沒收到新資料就顯示逾時警告
    staleAfterMs: 5000,

    // 歷史趨勢圖與 CSV 匯出最多保留幾筆
    historyLimit: 300,

    // 示範模式產生一筆模擬資料的間隔
    demoIntervalMs: 500,

    // localStorage 儲存使用者設定的 key
    storageKey: 'esp32-afg-monitor-settings',

    // 靜電輸出校正：output_kv = slopeKvPerV * offset_v + interceptKv
    // 來源：thesis/data/tl071a-offset-output.csv 的 13 筆 TL071a 數據
    // 線性迴歸（分析見 thesis/docs/calibration-analysis.md）。
    // 有效校正範圍為 offset 0.91-2.51 V；超出範圍的換算值屬外推，
    // 網頁會標示「超出校正範圍，僅供參考」。
    // 更新校正係數時，必須同步修改三處：
    //   1. 本檔 calibration
    //   2. firmware/esp32_afg_monitor/esp32_afg_monitor.ino 的校正常數
    //   3. thesis/firmware/1016d-mqtt-oled-monitor/1016d.ino 的校正常數
    calibration: {
      slopeKvPerV: 1.2727,
      interceptKv: -0.1071,
      validOffsetMinV: 0.91,
      validOffsetMaxV: 2.51,
      rSquared: 0.9127,
      rmseKv: 0.183
    }
  };

  root.ESP32_AFG_CONFIG = config;

  // Node 測試載入用（瀏覽器沒有 module，不會執行）
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = config;
  }
})(typeof window !== 'undefined' ? window : globalThis);
