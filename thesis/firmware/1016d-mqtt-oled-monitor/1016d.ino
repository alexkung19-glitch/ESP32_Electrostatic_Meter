/*
 * 論文版韌體（1016d）：OLED + Wi-Fi + MQTT over TLS (8883)
 * 注意：此檔已去敏——原檔硬編碼的 Wi-Fi SSID / 密碼已移除，
 * 改由同目錄 config.h 提供（範本見 config.example.h）。
 * 另已加入 kV 校正換算：payload 新增 output_kv 欄位（保留原欄位），
 * OLED 與 Serial 同步顯示靜電輸出 kV；其餘邏輯不變。
 */

#include <WiFi.h>
#include <Wire.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include "SSD1306Wire.h" // ESP8266 and ESP32 OLED driver for SSD1306 displays
#if __has_include("config.h")
#include "config.h"  // Wi-Fi 設定（由 config.example.h 複製，勿提交 config.h）
#else
#error "找不到 config.h：請複製同目錄 config.example.h 為 config.h 並填入 Wi-Fi 帳密後再編譯"
#endif

// OLED I2C 腳位與位址設定
#define OLED_ADDRESS 0x3C
#define SDA_PIN 21       // ESP32 預設 SDA 腳位
#define SCL_PIN 22       // ESP32 預設 SCL 腳位

// 類比輸入腳位 (GPIO 36 / VP)
#define ANALOG_PIN 36 

// 初始化 SSD1306Wire 物件
SSD1306Wire display(OLED_ADDRESS, SDA_PIN, SCL_PIN);

// WiFi 設置

// MQTT 設置 (與 index.html 網頁端完全對應)
const char* MQTT_SERVER = "broker.emqx.io";
const int MQTT_PORT = 8883;                  // TLS/SSL 連接埠 (對應網頁 WSS 8084 埠)
const char* MQTT_CLIENT_ID = "esp32-afg-meter";
const char* MQTT_TOPIC = "iot/electrostatic/field";

// 靜電輸出校正：output_kv = CAL_SLOPE_KV_PER_V * offset + CAL_INTERCEPT_KV
// 來源：13 筆 TL071a 校正數據線性迴歸（R2=0.9127，RMSE 約 0.183 kV），
// 見 thesis/docs/calibration-analysis.md 與 thesis/data/tl071a-offset-output.csv。
// 有效校正範圍 offset 0.91-2.51 V；超出範圍為外推，僅供參考（OLED 以 * 標示）。
// 更新係數時必須同步三處：本檔、assets/js/config.js 的 calibration、
// firmware/esp32_afg_monitor/esp32_afg_monitor.ino 的校正常數。
const float CAL_SLOPE_KV_PER_V = 1.2727f;
const float CAL_INTERCEPT_KV = -0.1071f;
const float CAL_VALID_OFFSET_MIN_V = 0.91f;
const float CAL_VALID_OFFSET_MAX_V = 2.51f;

// 初始化 Secure Client 與 MQTT 物件
WiFiClientSecure espClient;
PubSubClient mqttClient(espClient);

// WiFi 連線函式（有逾時上限：連不上時回傳 false，讓 loop 繼續取樣與 OLED 顯示，
// 之後由 loop 定期重試；舊版為無限等待，AP 不在時整機卡住）
bool connectWiFi() {
  WiFi.disconnect(true);
  delay(100);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  
  Serial.println("\nConnecting to WiFi...");
  int dotCount = 0;
  int retryAttempts = 0;
  
  while (WiFi.status() != WL_CONNECTED) {
    display.clear();
    display.setFont(ArialMT_Plain_10);
    display.setTextAlignment(TEXT_ALIGN_LEFT);
    
    display.drawString(0, 0, "ESP32 Static Meter");
    display.drawString(0, 16, "Reconnecting WiFi...");
    display.drawString(0, 32, "SSID: " + String(WIFI_SSID));
    
    String dots = "";
    for (int i = 0; i <= dotCount; i++) {
      dots += ".";
    }
    display.drawString(0, 48, "Status: Waiting" + dots);
    display.display();

    Serial.print(".");
    dotCount = (dotCount + 1) % 4;
    delay(500);

    retryAttempts++;
    if (retryAttempts == 20) {
      Serial.println("\nWiFi response timeout. Resetting WiFi stack...");
      WiFi.disconnect(true);
      delay(200);
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    if (retryAttempts > 40) {  // 約 20 秒仍連不上：先放棄本次，回到 loop
      Serial.println("\nWiFi connect timeout, will retry later.");
      display.clear();
      display.drawString(0, 0, "ESP32 Static Meter");
      display.drawString(0, 16, "WiFi Failed");
      display.drawString(0, 32, "Retrying later...");
      display.display();
      return false;
    }
  }

  Serial.println("\nWiFi Connected!");
  Serial.print("IP Address: ");
  Serial.println(WiFi.localIP());

  display.clear();
  display.drawString(0, 0, "ESP32 Static Meter");
  display.drawString(0, 16, "WiFi Connected!");
  display.drawString(0, 32, "IP:");
  display.drawString(0, 48, WiFi.localIP().toString());
  display.display();

  delay(1500);
  return true;
}

// MQTT 連線函式（每次呼叫只嘗試一次；失敗由 loop 間隔重試，
// 避免 broker 不通時長時間卡住取樣與顯示）
void connectMQTT() {
  static int attempts = 0;
  if (!mqttClient.connected()) {
    attempts++;
    Serial.print("Attempting MQTT connection... (");
    Serial.print(attempts);
    Serial.println(")");

    display.clear();
    display.setFont(ArialMT_Plain_10);
    display.setTextAlignment(TEXT_ALIGN_LEFT);
    display.drawString(0, 0, "ESP32 Static Meter");
    display.drawString(0, 16, "Connecting MQTT...");
    display.drawString(0, 32, "Broker: emqx.io");
    display.drawString(0, 48, "Attempt: " + String(attempts));
    display.display();

    // 使用硬體亂數產生唯一 Client ID，避免與其他裝置衝突被踢斷
    String clientId = String(MQTT_CLIENT_ID) + "-" + String((uint32_t)esp_random(), HEX);

    if (mqttClient.connect(clientId.c_str())) {
      attempts = 0;
      Serial.println("MQTT Connected!");
      
      display.clear();
      display.drawString(0, 0, "ESP32 Static Meter");
      display.drawString(0, 16, "MQTT Connected!");
      display.drawString(0, 32, "Topic:");
      display.drawString(0, 48, MQTT_TOPIC);
      display.display();
      delay(1200);
    } else {
      Serial.print("MQTT Connect failed, rc=");
      Serial.println(mqttClient.state());
    }
  }
}

void setup() {
  Serial.begin(115200);

  // 設定 ESP32 ADC 解析度為 12-bit (0 ~ 4095)，衰減 11dB 量程約 0-3.3V
  // （明確設定，不依賴 core 預設值；與一般版韌體一致）
  analogReadResolution(12);
  analogSetPinAttenuation(ANALOG_PIN, ADC_11db);

  if (String(WIFI_SSID) == "YOUR_WIFI_SSID") {
    Serial.println("[警告] config.h 仍是範本佔位符，請填入真實 Wi-Fi 帳密");
  }

  // 初始化 OLED 螢幕
  display.init();
  // display.flipScreenVertically();
  display.setFont(ArialMT_Plain_10);

  // 顯示開機畫面
  display.clear();
  display.drawString(0, 0, "ESP32 Static Meter");
  display.drawString(0, 16, "Initializing...");
  display.display();
  delay(1000);

  // 1. 執行 WiFi 連線（失敗不卡住，loop 會定期重試）
  bool wifiOk = connectWiFi();

  // 2. 設定 MQTT TLS 加密連線
  // 警告：setInsecure() 只加密、不驗證 broker 憑證身分，有中間人攻擊風險；
  // 正式版應改用 espClient.setCACert() 載入 CA 憑證驗證。
  espClient.setInsecure();
  mqttClient.setServer(MQTT_SERVER, MQTT_PORT);

  // 3. 執行 MQTT 連線
  if (wifiOk) {
    connectMQTT();
  }
}

void loop() {
  // 1. 檢查 Wi-Fi 狀態；斷線時每 15 秒重試一次，其餘時間照常取樣顯示
  // 首次進 loop 時以當下時間起算，避免 setup 剛失敗就立刻再卡 20 秒重連
  static unsigned long lastWifiRetryAt = millis();
  static unsigned long lastMqttRetryAt = 0;
  if (WiFi.status() != WL_CONNECTED &&
      millis() - lastWifiRetryAt >= 15000) {
    lastWifiRetryAt = millis();
    Serial.println("\nWiFi Disconnected! Initializing reconnection...");
    connectWiFi();
  }

  // 2. 檢查 MQTT 狀態；斷線時每 5 秒重試一次（Wi-Fi 通了才試）
  if (WiFi.status() == WL_CONNECTED && !mqttClient.connected() &&
      millis() - lastMqttRetryAt >= 5000) {
    lastMqttRetryAt = millis();
    connectMQTT();
  }
  if (mqttClient.connected()) {
    mqttClient.loop();
  }

  // 3. 連續取樣 200 ms
  unsigned long startTime = millis();
  int maxVal = 0;
  int minVal = 4095;
  uint32_t sumVal = 0;  // 200ms/500us 約 400 點，最大約 400*4095=1.64M，32-bit 不溢位
  int sampleCount = 0;

  while (millis() - startTime < 200) {
    int val = analogRead(ANALOG_PIN);
    if (val > maxVal) maxVal = val;
    if (val < minVal) minVal = val;
    sumVal += val;
    sampleCount++;
    
    delayMicroseconds(500);
  }

  // 4. 計算 Vpp 與 Offset
  float vpp = 0.0;
  float offsetVoltage = 0.0;

  if (sampleCount > 0) {
    vpp = (maxVal - minVal) * (3.3 / 4096.0);
    offsetVoltage = (sumVal / (float)sampleCount) * (3.3 / 4096.0);
  }

  // 4b. 校正換算靜電輸出（kV）；超出有效範圍仍照常輸出，但標示外推
  float outputKv = CAL_SLOPE_KV_PER_V * offsetVoltage + CAL_INTERCEPT_KV;
  bool calibrationInRange =
      offsetVoltage >= CAL_VALID_OFFSET_MIN_V &&
      offsetVoltage <= CAL_VALID_OFFSET_MAX_V;

  // 5. 組裝並發送 JSON 封包給 index.html 網頁接收
  if (mqttClient.connected()) {
    String payload = "{";
    payload += "\"vpp\":" + String(vpp, 3) + ",";
    payload += "\"offset\":" + String(offsetVoltage, 3) + ",";
    payload += "\"output_kv\":" + String(outputKv, 3) + ",";
    payload += "\"adc_min\":" + String(minVal) + ",";
    payload += "\"adc_max\":" + String(maxVal);
    payload += "}";

    if (!mqttClient.publish(MQTT_TOPIC, payload.c_str())) {
      Serial.println("[MQTT] publish 失敗（連線可能已中斷，將於下個週期重連）");
    }
  }

  // 6. 輸出至 Serial Monitor
  Serial.print("Vpp: ");
  Serial.print(vpp, 2);
  Serial.print(" V | Offset: ");
  Serial.print(offsetVoltage, 2);
  Serial.print(" V | Output: ");
  Serial.print(outputKv, 3);
  Serial.print(" kV");
  if (!calibrationInRange) {
    Serial.print(" (超出校正範圍，外推僅供參考)");
  }
  Serial.print(" | ADC Range: ");
  Serial.print(minVal);
  Serial.print(" - ");
  Serial.println(maxVal);

  // 7. 輸出至 OLED 螢幕顯示（128x64，5 行、行距 13px，kV 為主要結果）
  //    超出校正範圍時 kV 後加 * 表示外推僅供參考
  display.clear();
  display.setFont(ArialMT_Plain_10);
  display.setTextAlignment(TEXT_ALIGN_LEFT);

  display.drawString(0, 0, "ESP32 Static Meter");
  display.drawString(0, 13, "Output: " + String(outputKv, 2) + " kV" +
                                (calibrationInRange ? "" : " *"));
  display.drawString(0, 26, "Vpp:    " + String(vpp, 2) + " V");
  display.drawString(0, 39, "Offset: " + String(offsetVoltage, 2) + " V");
  display.drawString(0, 52, "ADC:    " + String(minVal) + " - " + String(maxVal));

  display.display();

  delay(800);
}
