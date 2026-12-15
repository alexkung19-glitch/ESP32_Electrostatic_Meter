#include <Wire.h>
#include "SSD1306Wire.h" // ESP8266 and ESP32 OLED driver for SSD1306 displays

// OLED I2C 腳位與位址設定
#define OLED_ADDRESS 0x3C
#define SDA_PIN 21       // ESP32 預設 SDA 腳位
#define SCL_PIN 22       // ESP32 預設 SCL 腳位

// 類比輸入腳位 (建議使用 GPIO 36 / VP)
#define ANALOG_PIN 36 

// 初始化 SSD1306Wire 物件 (I2C 位址, SDA, SCL)
SSD1306Wire display(OLED_ADDRESS, SDA_PIN, SCL_PIN);

void setup() {
  // 設定串口通訊
  Serial.begin(115200);

  // 設定 ESP32 ADC 解析度為 12-bit (0 ~ 4095)
  analogReadResolution(12);

  // 初始化 OLED 螢幕
  display.init();
  display.flipScreenVertically();      // 垂直翻轉畫面（若螢幕文字上下倒置可註解此行）
  display.setFont(ArialMT_Plain_10);   // 設定字型大小 (10px 高度)

  // 顯示開機畫面
  display.clear();
  display.drawString(0, 0, "ESP32 AFG Monitor");
  display.drawString(0, 16, "Initializing...");
  display.display();
  delay(1000);
}

void loop() {
  unsigned long startTime = millis();
  int maxVal = 0;
  int minVal = 4095;
  long sumVal = 0;
  int sampleCount = 0;

  // 連續取樣 200 ms (捕捉低頻波形峰值與均值)
  while (millis() - startTime < 200) {
    int val = analogRead(ANALOG_PIN);
    if (val > maxVal) maxVal = val;
    if (val < minVal) minVal = val;
    sumVal += val;
    sampleCount++;
    
    delayMicroseconds(500); // 採樣時間間隔
  }

  // 計算峰對峰電壓 (Vpp) 與直流偏移 (Offset Voltage)
  // ESP32 參考電壓 3.3V，解析度 12-bit (4096 階)
  float vpp = 0.0;
  float offsetVoltage = 0.0;

  if (sampleCount > 0) {
    vpp = (maxVal - minVal) * (3.3 / 4096.0);
    offsetVoltage = (sumVal / (float)sampleCount) * (3.3 / 4096.0);
  }

  // 1. 輸出至 Serial Monitor (供除錯與紀錄)
  Serial.print("Vpp: ");
  Serial.print(vpp, 2);
  Serial.print(" V | Offset: ");
  Serial.print(offsetVoltage, 2);
  Serial.print(" V | ADC Range: ");
  Serial.print(minVal);
  Serial.print(" - ");
  Serial.println(maxVal);

  // 2. 輸出至 OLED 螢幕顯示
  display.clear(); // 清除畫面

  display.setFont(ArialMT_Plain_10);
  display.setTextAlignment(TEXT_ALIGN_LEFT);

  // 第一行：標題
  display.drawString(0, 0, "ESP32 AFG Monitor");

  // 第二行：Vpp 峰對峰電壓
  display.drawString(0, 16, "Vpp:    " + String(vpp, 2) + " V");

  // 第三行：DC Offset 電壓
  display.drawString(0, 32, "Offset: " + String(offsetVoltage, 2) + " V");

  // 第四行：ADC 原始最小值/最大值
  display.drawString(0, 48, "ADC:    " + String(minVal) + " - " + String(maxVal));

  // 送出畫面渲染
  display.display();

  // 延遲以保持總更新速率約每秒 1 次
  delay(800);
}
