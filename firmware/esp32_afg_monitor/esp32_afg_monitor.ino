/*
 * ESP32 靜電計韌體（一般版，無 OLED）
 *
 * 功能：週期取樣 ADC，計算一段取樣窗內的 adc_min / adc_max，
 *       換算 vpp（峰對峰電壓）與 offset（取樣平均電壓），
 *       再以校正公式換算靜電輸出 output_kv，
 *       以 JSON publish 到 MQTT，網頁端（index.html）訂閱顯示。
 *
 * 資料格式：{"vpp":1.234,"offset":1.650,"output_kv":1.993,"adc_min":1200,"adc_max":2700}
 *
 * 需要的函式庫（Arduino IDE「管理函式庫」安裝）：
 *   - PubSubClient（作者 Nick O'Leary）
 *   WiFi.h 為 ESP32 Arduino core 內建，不需另外安裝。
 *
 * 接線 / 安全警告：
 *   - 訊號接 ADC_PIN（預設 GPIO36 / VP，僅輸入腳位，ADC1，與論文版韌體一致）。
 *   - ESP32 ADC 輸入不可超過 3.3V，也不可為負電壓，否則可能損壞晶片。
 *     訊號源（例如 AFG 函數產生器）請先衰減 / 偏壓到 0-3.3V 範圍，
 *     並與 ESP32 共地（GND 相連）。
 *   - 使用 Wi-Fi 時請用 ADC1 腳位（GPIO32-39）；ADC2 會與 Wi-Fi 衝突。
 *
 * 使用前：複製 config.example.h 為 config.h 並填入 Wi-Fi 帳密。
 */

#include <WiFi.h>
#include <PubSubClient.h>

#if __has_include("config.h")
#include "config.h"
#else
#error "找不到 config.h：請複製同目錄 config.example.h 為 config.h 並填入 Wi-Fi 帳密後再編譯"
#endif

// ---- 可調整常數 -----------------------------------------------------------
#ifndef MQTT_HOST
#define MQTT_HOST "broker.emqx.io"
#endif
#ifndef MQTT_PORT
#define MQTT_PORT 1883  // 韌體走 TCP；網頁端走 WSS 8084，連的是同一個 broker
#endif
#ifndef MQTT_TOPIC
#define MQTT_TOPIC "iot/electrostatic/field"
#endif

static const int ADC_PIN = 36;                 // ADC 輸入腳位（GPIO36 / VP）
static const int SAMPLE_COUNT = 1000;          // 每個取樣窗的取樣點數（連續取樣，窗長約數十 ms，視 ADC 速度）
static const unsigned long PUBLISH_INTERVAL_MS = 500;  // 發布間隔
static const float ADC_VREF = 3.3f;            // ADC 滿刻度電壓（校正常數）
static const float ADC_FULL_SCALE = 4096.0f;   // 12-bit（4096 階，與論文版韌體一致）
// 校正：若用電表量測發現讀值系統性偏高/偏低，調整 ADC_VREF，
// 或在這裡加上增益/偏移校正係數後套用到 vpp 與 offset。
static const float VOLTAGE_GAIN = 1.0f;
static const float VOLTAGE_OFFSET_CORRECTION = 0.0f;

// 靜電輸出校正：output_kv = CAL_SLOPE_KV_PER_V * offset + CAL_INTERCEPT_KV
// 來源：13 筆 TL071a 校正數據線性迴歸（R2=0.9127，RMSE 約 0.183 kV），
// 見 thesis/docs/calibration-analysis.md 與 thesis/data/tl071a-offset-output.csv。
// 有效校正範圍 offset 0.91-2.51 V；超出範圍為外推，僅供參考（log 會提示）。
// 更新係數時必須同步三處：本檔、assets/js/config.js 的 calibration、
// thesis/firmware/1016d-mqtt-oled-monitor/1016d.ino 的校正常數。
static const float CAL_SLOPE_KV_PER_V = 1.2727f;
static const float CAL_INTERCEPT_KV = -0.1071f;
static const float CAL_VALID_OFFSET_MIN_V = 0.91f;
static const float CAL_VALID_OFFSET_MAX_V = 2.51f;
// --------------------------------------------------------------------------

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

unsigned long lastPublishAt = 0;
unsigned long lastWifiAttemptAt = 0;
unsigned long lastMqttAttemptAt = 0;

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  unsigned long now = millis();
  // 每 15 秒才重新發起連線：太頻繁呼叫 WiFi.begin 會打斷正在進行的連線協商
  if (lastWifiAttemptAt != 0 && now - lastWifiAttemptAt < 15000) return;
  lastWifiAttemptAt = now;

  Serial.printf("[WiFi] 連線到 %s ...\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void connectMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  unsigned long now = millis();
  if (now - lastMqttAttemptAt < 3000) return;  // 每 3 秒重試
  lastMqttAttemptAt = now;

  String clientId = "esp32-afg-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.printf("[MQTT] 連線到 %s:%d（clientId=%s）...\n",
                MQTT_HOST, MQTT_PORT, clientId.c_str());
  if (mqtt.connect(clientId.c_str())) {
    Serial.println("[MQTT] 已連線");
  } else {
    Serial.printf("[MQTT] 連線失敗，state=%d，稍後重試\n", mqtt.state());
  }
}

void sampleAndPublish() {
  int adcMin = 4095;
  int adcMax = 0;
  uint32_t adcSum = 0;  // 最大 1000*4095=4,095,000，32-bit 不溢位
  for (int i = 0; i < SAMPLE_COUNT; i++) {
    int value = analogRead(ADC_PIN);
    if (value < adcMin) adcMin = value;
    if (value > adcMax) adcMax = value;
    adcSum += value;
  }

  float voltsPerCount = ADC_VREF / ADC_FULL_SCALE;
  float vpp = (adcMax - adcMin) * voltsPerCount * VOLTAGE_GAIN;
  // offset = 取樣平均電壓（sum / count * 3.3 / 4096），與論文版 1016a/1016d 一致
  float offset = (adcSum / (float)SAMPLE_COUNT) * voltsPerCount * VOLTAGE_GAIN
                 + VOLTAGE_OFFSET_CORRECTION;

  // 校正換算靜電輸出（kV）；超出有效範圍仍照常輸出，但標示外推
  float outputKv = CAL_SLOPE_KV_PER_V * offset + CAL_INTERCEPT_KV;
  bool calibrationInRange =
      offset >= CAL_VALID_OFFSET_MIN_V && offset <= CAL_VALID_OFFSET_MAX_V;

  char payload[160];
  snprintf(payload, sizeof(payload),
           "{\"vpp\":%.3f,\"offset\":%.3f,\"output_kv\":%.3f,\"adc_min\":%d,\"adc_max\":%d}",
           vpp, offset, outputKv, adcMin, adcMax);

  bool ok = mqtt.publish(MQTT_TOPIC, payload);
  Serial.printf("[Publish] %s -> %s %s\n", MQTT_TOPIC, payload, ok ? "OK" : "FAILED");
  Serial.printf("[Output] %.3f kV%s\n", outputKv,
                calibrationInRange ? "" : " (超出校正範圍，外推僅供參考)");
}

void setup() {
  Serial.begin(115200);
  delay(100);
  Serial.println("\nESP32 Electrostatic Meter 啟動");

  analogReadResolution(12);                    // 12-bit（0-4095）
  analogSetPinAttenuation(ADC_PIN, ADC_11db);  // 量程約 0-3.3V

  if (String(WIFI_SSID) == "your-wifi-ssid") {
    Serial.println("[警告] config.h 仍是範本佔位符，請填入真實 Wi-Fi 帳密");
  }

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  connectWifi();
}

void loop() {
  connectWifi();   // Wi-Fi 斷線自動重連
  connectMqtt();   // MQTT 斷線自動重連
  mqtt.loop();

  unsigned long now = millis();
  if (mqtt.connected() && now - lastPublishAt >= PUBLISH_INTERVAL_MS) {
    lastPublishAt = now;
    sampleAndPublish();
  }
}
