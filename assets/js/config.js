/**
 * ESP32 AFG Monitor 預設設定
 *
 * 直接修改這裡的預設值即可；使用者在網頁上改的 broker / topic
 * 會存在瀏覽器 localStorage，優先於這裡的預設值。
 * 注意：這是公開的靜態檔案，不要把任何密碼或 token 寫進來。
 */
(function (root) {
  'use strict';

  var config = {
    // MQTT over WebSocket（瀏覽器用）。韌體端走 TCP 1883，見 firmware/。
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
    storageKey: 'esp32-afg-monitor-settings'
  };

  root.ESP32_AFG_CONFIG = config;

  // Node 測試載入用（瀏覽器沒有 module，不會執行）
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = config;
  }
})(typeof window !== 'undefined' ? window : globalThis);
