# ESP32 靜電計

碩士論文專案：以 TL071 前端 + ESP32 ADC 量測靜電輸出，計算峰對峰電壓（Vpp）、
直流偏移（Offset）並以校正公式換算靜電輸出（kV），透過 MQTT 即時顯示在網頁上。網頁是純靜態檔案，可直接放在 GitHub Pages；
韌體是 Arduino sketch，兩邊透過同一個 MQTT broker / topic 溝通。

## 架構

```text
感測前端 (TL071)                MQTT Broker                     瀏覽器
  │ 0-3.3V                        broker.emqx.io                 index.html
  ▼                               ┌─────────────┐               ┌──────────────┐
┌─────────┐  Wi-Fi + MQTT (TCP)   │  topic:     │  MQTT over    │ MQTT.js      │
│  ESP32  │ ──── port 1883 ─────▶ │ iot/        │ ── WSS 8084 ─▶│ 即時數值     │
│ GPIO36  │  JSON publish         │ electrostatic│               │ 趨勢圖/統計  │
│  ADC    │                       │ /field      │               │ CSV 匯出     │
└─────────┘                       └─────────────┘               └──────────────┘
```

- 韌體走一般 MQTT TCP（1883）；瀏覽器不能開 TCP socket，所以網頁走
  MQTT over WebSocket（WSS 8084）。兩者連到同一個 broker、訂閱/發布同一個 topic。
- 沒有硬體也可以先用網頁的「示範模式」看畫面效果。
- 論文版韌體（1016d）走 MQTT over TLS（8883）並有 OLED 本地顯示，
  位於 [`thesis/firmware/`](thesis/firmware/)，payload 與本網頁相同；
  上圖的 1883 是一般版韌體（`firmware/esp32_afg_monitor/`）的作法。

## 檔案結構

```text
.
├── index.html                  # 網頁標記（GitHub Pages 入口）
├── assets/
│   ├── css/style.css           # 樣式
│   └── js/
│       ├── config.js           # 預設 broker / topic 等設定
│       └── app.js              # 前端邏輯（純函式可被 Node 測試載入）
├── firmware/
│   └── esp32_afg_monitor/
│       ├── esp32_afg_monitor.ino   # ESP32 Arduino 韌體
│       ├── config.example.h        # Wi-Fi 設定範本（複製為 config.h）
│       └── config.h                # 你的 Wi-Fi 帳密（已被 .gitignore 忽略）
├── thesis/                     # 碩士論文整理（韌體版本、校正數據、外殼說明）
├── tests/
│   └── app.test.js             # Node 內建 test runner 測試
└── .gitignore
```

## 快速開始：網頁

### GitHub Pages

1. 把這個 repo 推到 GitHub。
2. 在 repo 的 **Settings → Pages** 選擇從 branch 部署（例如 `main` / root）。
3. 開啟 Pages 給的網址即可，所有路徑都是相對路徑，不需改設定。

### 本機開啟

直接用瀏覽器開啟 `index.html` 即可；或起一個靜態伺服器：

```bash
python3 -m http.server 8000
# 開啟 http://localhost:8000
```

開啟頁面後會自動連線到預設 broker 並訂閱預設 topic。
也可以在頁面上修改 Broker / Topic 後按「連線」，
設定會存在瀏覽器 `localStorage`，下次開啟自動套用；
要改「預設值」則編輯 `assets/js/config.js`。

## 快速開始：韌體

1. 安裝 [Arduino IDE](https://www.arduino.cc/en/software)，並在
   「偏好設定 → 額外的開發板管理員網址」加入 ESP32 core，
   再到開發板管理員安裝 **esp32 by Espressif Systems**。
2. 在「管理函式庫」安裝 **PubSubClient**（作者 Nick O'Leary）。
   `WiFi.h` 是 ESP32 core 內建，不需另外安裝。
3. 複製設定範本並填入 Wi-Fi 帳密（`config.h` 已被 `.gitignore` 忽略，不要提交）：

   ```bash
   cp firmware/esp32_afg_monitor/config.example.h firmware/esp32_afg_monitor/config.h
   ```

4. 用 Arduino IDE 開啟 `firmware/esp32_afg_monitor/esp32_afg_monitor.ino`，
   選擇你的 ESP32 開發板與序列埠，按上傳。
5. 開啟序列埠監控視窗（115200 baud）確認 Wi-Fi / MQTT 連線與 publish log。
6. 回到網頁，應該會看到數值即時更新。

### 接線與電壓警告

- 訊號接 **GPIO36 / VP**（`ADC_PIN` 常數可改；與論文版韌體一致。請用 ADC1 的 GPIO32–39，
  ADC2 會與 Wi-Fi 衝突）。
- **ESP32 ADC 輸入不可超過 3.3V，也不可為負電壓**，否則可能損壞晶片。
  訊號源請先衰減 / 偏壓到 0–3.3V 範圍，並與 ESP32 共地（GND 相連）。
- 換算以 3.3V / 4096 為準（12-bit，4096 階）。若與電表量測有系統性誤差，
  調整韌體中的 `ADC_VREF`、`VOLTAGE_GAIN`、`VOLTAGE_OFFSET_CORRECTION` 校正常數。

## MQTT 資料格式

一般版韌體每 500 ms、論文版 1016d 約每 1 秒（200 ms 取樣窗 + 800 ms 間隔）
publish 一筆 JSON 到 `iot/electrostatic/field`：

```json
{ "vpp": 1.234, "offset": 1.650, "output_kv": 1.993, "adc_min": 1200, "adc_max": 2700 }
```

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `vpp` | number | 峰對峰電壓（V），由取樣窗內 ADC 最大/最小值換算 |
| `offset` | number | 直流偏移（V），取樣窗平均電壓（sum/count × 3.3/4096） |
| `output_kv` | number | 靜電輸出（kV），校正換算 `1.2727 × offset − 0.1071`；韌體未提供時網頁自動由 offset 換算 |
| `adc_min` | int | 取樣窗內 ADC 最小值（0–4095） |
| `adc_max` | int | 取樣窗內 ADC 最大值（0–4095） |

校正公式來自 13 筆 TL071a 數據（R²=0.9127，RMSE≈0.183 kV，
有效範圍 Offset 0.91–2.51 V，見 `thesis/docs/calibration-analysis.md`）。
係數在網頁 `assets/js/config.js` 的 `calibration` 與兩支韌體
（`firmware/esp32_afg_monitor/`、`thesis/firmware/1016d-mqtt-oled-monitor/`）
的校正常數，更新時三處必須同步。Offset 超出校正範圍時，
換算值仍顯示但標示「超出校正範圍，僅供參考」（外推）。

網頁端對異常資料做安全處理：NaN / 非數字 / 超出合理範圍的欄位會被忽略
（不 clamp 成假值）、ADC 超出 0–4095 會 clamp、`adc_min > adc_max` 會互換，
並在頁面上顯示警告訊息。欄位可缺漏（顯示為 `--`），
但至少要有一個有效欄位。

## 網頁功能

- 連線 / 斷線按鈕，可編輯 broker（`ws://` 或 `wss://`）與 topic，設定存 `localStorage`。
- **靜電輸出 kV 卡片**：顯示校正換算值（公式、R²/RMSE、有效範圍註明於卡片下方），
  超出校正範圍標示外推警告，卡片下方有 kV 平均 / 最大。
- **示範模式**：無硬體時產生模擬波形資料，格式與真實韌體一致（含 kV 換算）；
  切換示範/真實連線時會清空歷史，避免模擬資料混入統計與 CSV。
- 歷史趨勢圖（canvas 自繪，無外部圖表庫）：Vpp 與 Offset 兩條線。
- 統計：已接收封包數、Vpp 平均 / 最大、kV 平均 / 最大。
- 資料逾時提示：超過 5 秒未收到新資料顯示警告（可在 `config.js` 調整）。
- 匯出 CSV：把目前保留的歷史資料下載成 CSV（含 `output_kv` 欄位）。
- 錯誤與警告直接顯示在頁面上，不只寫在 console。

## 碩士論文：ESP32 靜電計

本專案同時是碩士論文「ESP32 靜電計（靜電場量測）」的即時監控端。
論文相關檔案整理在 [`thesis/`](thesis/README.md)：

- 論文五章初稿（[`thesis/manuscript/`](thesis/manuscript/README.md)：摘要、緒論、文獻探討、研究方法、結果與分析、結論與建議）
- 系統架構與版本演進（舊版 → 1016a OLED 版 → 1016d OLED + MQTT TLS 版）
- 論文版韌體原始碼（已去敏，Wi-Fi 帳密改由 `config.h` 提供）
- TL071 校正數據（CSV）與校正分析（Offset → Output kV 線性關係，換算已實作於網頁與韌體）
- SolidWorks 外殼版本紀錄與待補事項

## 測試

前端純函式（解析 / 驗證 / CSV 等）用 Node 內建 test runner 測試，不需 `npm install`：

```bash
node --test
node --check assets/js/app.js
node --check assets/js/config.js
```

## 常見問題 / 除錯

- **網頁已連線但一直沒資料**：先確認 ESP32 序列埠 log 有 publish；
  再確認韌體與網頁的 topic 完全相同（注意大小寫與斜線）。
  公開 broker 上 topic 是共用的，也可能收到別人裝置的資料。
- **網頁連不上 broker**：瀏覽器只能用 `ws://` / `wss://`，
  填 `mqtt://...:1883` 會被擋下；HTTPS 頁面（GitHub Pages）必須用 `wss://`。
- **ESP32 連不上 Wi-Fi**：確認 `config.h` 帳密正確、Wi-Fi 為 2.4 GHz
  （ESP32 不支援 5 GHz）。
- **讀值不準 / 一直貼在 0 或 4095**：多半是訊號超出 0–3.3V 被截斷，
  或沒有共地；先用電表 / 示波器確認訊號範圍，再談校正。
- **改了設定沒生效**：網頁設定存在 `localStorage`，優先於 `config.js`；
  清除瀏覽器網站資料，或直接在頁面上改回來。

## 安全提醒

- 預設使用公開 broker（`broker.emqx.io`）與公開 topic：
  **任何人都可以訂閱同一個 topic 看到你的資料，也可以 publish 假資料進來**。
  不要傳送敏感資料；正式使用請改成自己專屬、難以猜測的 topic，
  或自架 / 使用有帳號驗證的 broker。
- Wi-Fi 帳密只放在 `config.h`（已忽略版控），不要寫進 `.ino` 或提交到 Git。
- 網頁的 `config.js` 是公開靜態檔案，不要把任何密碼或 token 寫進去。

## Android APK / Windows EXE

不想只用網頁版時，同一套程式碼也可打包成 Android APK 與 Windows EXE，
成品放在 [GitHub Releases](https://github.com/alexkung19-glitch/ESP32_Electrostatic_Meter/releases) 下載。
打包方式（Capacitor + Electron、GitHub Actions 建置）見 [`app/README.md`](app/README.md)。
