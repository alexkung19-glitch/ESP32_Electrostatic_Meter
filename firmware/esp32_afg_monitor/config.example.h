#pragma once

// 複製這個檔案為同目錄下的 config.h，再填入自己的 Wi-Fi 帳密：
//   cp config.example.h config.h   （Windows 可直接複製檔案並改名）
// config.h 已被 .gitignore 忽略，不要把真實帳密提交到 Git。

#define WIFI_SSID "your-wifi-ssid"
#define WIFI_PASSWORD "your-wifi-password"

// 如需改 broker / topic，也可以取消下面註解覆寫預設值
// （預設值在 esp32_afg_monitor.ino，與網頁端 config.js 保持一致）。
// #define MQTT_HOST "broker.emqx.io"
// #define MQTT_PORT 1883
// #define MQTT_TOPIC "iot/electrostatic/field"
