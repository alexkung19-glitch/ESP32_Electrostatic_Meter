# ESP32 靜電計

本目錄整理碩士論文題目「ESP32 靜電計」的程式、校正數據與外殼設計紀錄，
並與 repo 根目錄的即時監控網頁（`../index.html`）對應。

> 注意：本目錄包含程式、校正數據、外殼紀錄，以及碩士論文五章初稿
> （[`manuscript/`](manuscript/README.md)，含中英文摘要、文獻探討、圖表清單與附錄規劃；
> 正式論文 PDF / Word 尚未組裝，學校格式待補）。
> 感測前端（TL071 電路）原始檔已備份於 [`hardware/easyeda/`](hardware/easyeda/README.md)，
> 含拓撲分析與 BOM；探頭/感測電極幾何與可變電阻實際設定值仍標示為「待確認」。

## 系統架構

```text
靜電場 / 待測電壓
      │
      ▼
┌────────────────┐   類比訊號（0–3.3 V 範圍）   ┌──────────────────────────────┐
│ 感測前端        │ ───────────────────────────▶ │ ESP32                        │
│ TL071 同相放大  │                              │  ADC：GPIO36 (VP)，12-bit     │
│ Av≥約31，R2衰減 │                              │  200 ms 取樣窗：               │
└────────────────┘                              │   Vpp = (max-min) × 3.3/4096  │
                                                │   Offset = 平均值 × 3.3/4096  │
                                                └───┬──────────────────┬───────┘
                                                    │                  │
                                          I2C SDA=21 / SCL=22     Wi-Fi + MQTT over TLS (8883)
                                                    │                  │ broker.emqx.io
                                                    ▼                  ▼ topic: iot/electrostatic/field
                                              OLED SSD1306        ┌──────────────┐  WSS 8084  ┌────────────┐
                                              本地顯示             │ MQTT Broker  │ ─────────▶ │ 網頁即時監控 │
                                              kV / Vpp / Offset / ADC └────────────┘            │ ../index.html│
                                                                                              └────────────┘
```

- **量測量**：每個 200 ms 取樣窗計算峰對峰電壓 `vpp` 與平均電壓 `offset`
  （注意：此處 Offset 是取樣平均電壓，不是波形中點），並記錄 `adc_min` / `adc_max`。
- **本地顯示**：OLED SSD1306（I2C 位址 0x3C，SDA=GPIO21、SCL=GPIO22）。
- **遠端監控**：MQTT TLS（8883）publish JSON
  `{"vpp":…,"offset":…,"output_kv":…,"adc_min":…,"adc_max":…}` 到 `iot/electrostatic/field`，
  網頁端以 MQTT over WSS（8084）訂閱同一 topic 顯示。
- **校正**：Offset（V）與輸出（kV）之間已有 13 筆校正數據與線性關係，
  見 [`docs/calibration-analysis.md`](docs/calibration-analysis.md)。
  kV 換算**已實作**：公式 `Output(kV) = 1.2727 × Offset(V) − 0.1071`
  （R²=0.9127，RMSE≈0.183 kV，有效範圍 Offset 0.91–2.51 V）寫入
  網頁（`assets/js/config.js` 的 `calibration`）、一般版韌體
  （`firmware/esp32_afg_monitor/`）與論文版 1016d（payload 新增
  `output_kv`、OLED 顯示 kV）；超出校正範圍時網頁/OLED/Serial 會標示外推。
  更新係數時三處必須同步。1016a 與舊版為歷史版本，未加入換算。

## 版本演進

日期以來源檔案的修改時間為準（檔案時間，不一定等於實際開發日期）。

| 版本 | 檔案時間 | 位置 | ADC 腳位 | 功能 | MQTT payload | 與現行網頁相容 |
| --- | --- | --- | --- | --- | --- | --- |
| 舊版 Electrostatic Meter | 2026-09-11 | `firmware/legacy-electrostatic-meter/` | GPIO34 | Wi-Fi + MQTT TLS、平均取樣 10 點、控制 topic（可遠端 reboot） | `{adc, voltage, timestamp, rssi, mac}` | ✗ |
| 1016a | 2026-10-16 | `firmware/1016a-oled-monitor/` | GPIO36 | OLED 本地顯示、200 ms 取樣窗算 Vpp/Offset、無網路 | —（無 MQTT） | — |
| 1016d | 2026-11-13 | `firmware/1016d-mqtt-oled-monitor/` | GPIO36 | 1016a + Wi-Fi + MQTT TLS 8883、隨機 client ID、重連處理、kV 換算（後加） | `{vpp, offset, output_kv, adc_min, adc_max}` | ✓ |
| 外殼 case → case02 | 2026-11-03 ~ 11-06 | `hardware/case/`（僅說明） | — | SolidWorks 外殼三個版本 | — | — |
| TL071 校正數據 | 2026-12-03 | `data/`、`docs/` | — | 13 筆 Offset vs Output 校正與分析 | — | — |

演進主線：舊版先打通 Wi-Fi/MQTT 上傳（但 payload 欄位與後來網頁不同、且上傳 MAC）；
1016a 專注本地量測與 OLED 顯示、改用 GPIO36 並確立 Vpp/Offset 的計算方式；
1016d 把兩者合併，payload 與網頁對齊，成為目前的主版本。

## 檔案對照表

| 來源檔案 | 整理後位置 | 處理方式 |
| --- | --- | --- |
| `1016a/1016a.ino` | `thesis/firmware/1016a-oled-monitor/1016a.ino` | 原檔複製（無秘密） |
| `1016d/1016d.ino` | `thesis/firmware/1016d-mqtt-oled-monitor/1016d.ino` | 移除硬編碼 Wi-Fi SSID/密碼，改 `#include "config.h"`；附 `config.example.h` |
| `ESP32_Electrostatic_Meter/ESP32_Electrostatic_Meter.ino` | `thesis/firmware/legacy-electrostatic-meter/ESP32_Electrostatic_Meter.ino` | 同上去敏（含被註解的舊密碼）；附 `config.example.h` |
| `1016d/TL071a.xlsx` | `thesis/data/tl071a-offset-output.csv` | 13 筆數據轉 CSV（`offset_v,output_kv`）；分析見 `thesis/docs/calibration-analysis.md` |
| `1016d/TL071a.png` | —（未複製進 repo） | AI 分析截圖，數值已重算並寫入校正分析文件 |
| `case/*.SLDPRT`（3 個） | `thesis/hardware/case/README.md` | 二進位檔未隨本次上傳，僅記錄版本資訊與建議 |

> 去敏說明：來源韌體中的 Wi-Fi 帳密已全數移除，改由各目錄的 `config.h`
> （由 `config.example.h` 複製填寫）提供；`config.h` 已被 `.gitignore` 忽略。
> **若原始密碼曾經公開分享過，建議更換 Wi-Fi 密碼。**

## 使用方式（論文版韌體）

1. Arduino IDE 安裝 ESP32 core 與函式庫：PubSubClient、
   ESP8266 and ESP32 OLED driver for SSD1306 display（提供 `SSD1306Wire.h`）；
   舊版另需 ArduinoJson。
2. 複製 `config.example.h` 為同目錄的 `config.h`，填入 Wi-Fi 帳密（1016a 不需網路，免此步）。
3. 開啟對應 `.ino`，選擇 ESP32 開發板與序列埠上傳；序列埠監控 115200 baud。
4. 1016d 上傳後，開啟 repo 根目錄網頁即可看到即時數值（同一 broker / topic）。

## 目前缺口與下一步建議

### 量測與校正
- [x] **kV 換算已實作**：校正公式 `Output(kV) = 1.2727 × Offset(V) − 0.1071`
      已寫入網頁（kV 卡片、統計、CSV）、一般版韌體與 1016d（payload
      `output_kv`、OLED、Serial），保留原始 V 值並標示適用範圍
      （Offset 0.91–2.51 V，超出標示外推僅供參考）。
      係數位置：網頁 `assets/js/config.js`、兩支韌體的校正常數，更新時三處同步。
- [ ] **校正實驗補強**：目前 n=13、無重複量測、無距離/溫濕度/感測條件紀錄；
      建議依 `docs/calibration-analysis.md` 的實驗設計補做重複量測與不確定度分析。
- [ ] **ADC 非線性校正**：ESP32 ADC 本身有非線性與個體差異，
      目前直接以 3.3/4096 換算；可考慮用已知電壓源做 ADC 校正（或 `esp_adc_cal`）。
- [ ] **取樣率 / 混疊**：200 ms 窗內每 500 µs 取樣一次（約 2 kS/s），
      對高頻訊號會有混疊，Vpp 只代表窗內極值；論文中應說明適用頻寬與限制。
- [x] **TL071 前端電路已備份**：EasyEDA 原始檔、拓撲分析與 BOM 見 `hardware/easyeda/`
      （同相放大、R1/R3 偏壓與增益耦合、R2/R7/C1 衰減低通至 GPIO36、單電源 5 V）。
- [ ] **前端待確認事項**：探頭幾何與量測距離定義、R1/R2/R3 實際設定值、探頭輸入端保護（ADC 節點已加 D1 BZT52C3V9 箝位，限制見論文 3.2.1）、
      電路圖 PDF/PNG 匯出（論文圖 3-2）。

### 系統與安全
- [ ] **TLS 未驗證憑證**：1016d 與舊版使用 `setInsecure()`，加密但不驗證 broker 身分；
      正式版應載入 CA 憑證驗證。
- [ ] **公開 broker / topic**：`broker.emqx.io` + 公開 topic 任何人可訂閱與 publish 假資料；
      建議改專屬 topic 或自架/有驗證的 broker。舊版還上傳 MAC 位址，應移除。
- [ ] **遠端 reboot 指令**（舊版 control topic）無驗證，任何人可觸發；勿在正式版保留。

### 文件與硬體
- [x] **論文五章初稿已建立**：見 [`manuscript/`](manuscript/README.md)
      （摘要、五章、參考文獻、圖表清單、附錄規劃）；正式 PDF/Word 待依學校格式組裝，
      口試簡報建議另行版控或連結。
- [ ] **外殼**：SLDPRT 建議匯出 STEP/STL 一併版控，並補尺寸/材質/列印參數
      （見 `hardware/case/README.md`）。
- [ ] **實驗紀錄模板**：每次量測記錄日期、距離、溫濕度、儀器設定，方便論文追溯。

## 相關文件

- 論文初稿（五章）：[`manuscript/README.md`](manuscript/README.md)
- 校正分析：[`docs/calibration-analysis.md`](docs/calibration-analysis.md)
- 最後檢查報告：[`docs/final-check.md`](docs/final-check.md)
- 校正原始數據：[`data/tl071a-offset-output.csv`](data/tl071a-offset-output.csv)
- 外殼說明：[`hardware/case/README.md`](hardware/case/README.md)
- EasyEDA 電路圖備份：[`hardware/easyeda/README.md`](hardware/easyeda/README.md)
- 網頁與一般版韌體：[repo 根目錄 README](../README.md)
