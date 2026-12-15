# ESP32 靜電計 — 最後檢查報告

檢查範圍：網頁（`index.html`、`assets/`）、一般版韌體
（`firmware/esp32_afg_monitor/`）、論文版主力韌體
（`thesis/firmware/1016d-mqtt-oled-monitor/`）、README 與 thesis 文件、`tests/`。
1016a 與 legacy 為歷史版本，僅檢查未修改。

## 一致性檢查（通過）

| 項目 | 結果 |
| --- | --- |
| 校正係數三處（`assets/js/config.js`、兩支韌體常數） | 一致：斜率 1.2727、截距 −0.1071、有效範圍 Offset 0.91–2.51 V |
| 校正數據重算 | 以 `thesis/data/tl071a-offset-output.csv` 重算：n=13、斜率 1.2727、截距 −0.1071、R²=0.9127、RMSE=0.183 kV，與文件一致 |
| MQTT topic | 三處一致：`iot/electrostatic/field` |
| ADC 腳位 | GPIO36（兩支韌體、README、thesis 文件一致） |
| Offset 定義 | 取樣平均電壓（sum/count × 3.3/4096），韌體與文件一致 |
| Payload 欄位 | `vpp` / `offset` / `output_kv` / `adc_min` / `adc_max`，韌體、網頁、README 一致 |
| 連接埠 | 一般版韌體 TCP 1883、論文版 TLS 8883、網頁 WSS 8084，文件已區分說明 |
| Publish 間隔 | 一般版 500 ms；論文版約 1 秒（200 ms 取樣窗 + 800 ms 間隔），README 已註明 |
| 去敏掃描 | 通過：repo 內無 Wi-Fi 帳密 / token 殘留，`config.example.h` 皆為佔位符 |

## 發現的問題與修正

### 較重要

1. **1016d Wi-Fi 連不上時無限卡住**：`connectWiFi()` 原為無限等待迴圈，
   AP 不在或密碼錯誤時整機停在連線畫面、不取樣。改為約 20 秒逾時回傳，
   `loop()` 每 15 秒重試，其餘時間照常取樣、OLED 與 Serial 顯示。
2. **1016d MQTT 重連阻塞**：原連續嘗試 5 次（含 TLS 握手與延遲），
   broker 不通時長時間卡住量測。改為每次只嘗試一次、loop 每 5 秒重試；
   publish 失敗改為 Serial 明確提示（原忽略回傳值）。
3. **示範資料污染真實量測**：網頁切換示範/真實連線時歷史未清空，
   模擬值會混入統計與 CSV 匯出。改為切換資料來源時清空歷史與封包數。
4. **異常值被 clamp 成假資料**：`vpp` / `offset` / `output_kv` 超出合理範圍時
   原會 clamp 後當真值顯示與記錄。改為忽略該欄位並警告
   （ADC 0–4095 的 clamp 保留，屬硬體範圍）；`output_kv` 異常時改由 offset 換算。

### 一般

5. **手動斷線/停止示範後仍跳逾時警告**：加入監測狀態旗標，非連線中不顯示逾時警告。
6. **Topic 驗證不完整**：補擋 `+` 萬用字元與控制字元（原只擋 `#` 與空白）。
7. **Broker URL 可含帳密**：設定會存入 `localStorage`，改為拒絕含帳號密碼的 URL。
8. **CSV 公式注入**：字串欄位以 `= + - @` 等開頭時加前綴單引號跳脫；
   補上 CSV 跳脫測試。
9. **`config.h` 缺失時編譯錯誤不友善**：兩支韌體改用 `__has_include` +
   `#error` 明確提示複製 `config.example.h`；開機時若仍為佔位符帳密，Serial 警告。
10. **1016d ADC 衰減未明確設定**：補 `analogSetPinAttenuation(ANALOG_PIN, ADC_11db)`，
    與一般版一致，不依賴 core 預設值。
11. **取樣總和型別**：`sum` 改 `uint32_t` 並註明溢位估算
    （1016d 約 400 點 × 4095 ≈ 1.64M；一般版 1000 點 × 4095 ≈ 4.10M，32-bit 安全）。
12. **一般版 Wi-Fi 重連太頻繁**：`WiFi.begin` 重試間隔 5 秒改 15 秒，
    避免打斷進行中的連線協商。
13. **1016d payload 精度**：`vpp` / `offset` 由 2 位小數改 3 位，與一般版一致，
    減少網頁重算 kV 時的量化誤差（格式仍相容）。
14. **命名一致**：專案標題統一為「ESP32 靜電計」；OLED 標題改
    `ESP32 Static Meter`（OLED 字型不支援中文）；CSV 匯出檔名同步更新。
    內部識別字（`ESP32_AFG_CONFIG`、localStorage key、clientId 前綴）保留以免破壞相容。
15. **文件與程式對齊**：thesis 版本表 1016d payload 補 `output_kv`；
    架構圖 OLED 顯示補 kV；README 開頭改以靜電計為主軸、註明兩版 publish 間隔差異。
16. **無障礙**：狀態徽章加 `aria-live`、趨勢圖 canvas 加 `role="img"` 與標籤、
    輸入欄加 `autocomplete="off"`；既有 label 關聯完整。
17. **XSS 檢查**：外部資料一律以 `textContent` 顯示，無 `innerHTML` / `eval` 使用。
18. **MQTT.js CDN 載入失敗**：已有錯誤提示且示範模式仍可用；
    CDN 未鎖版本（unpkg 最新版）為已知限制，見下方。

## 測試結果（已驗證）

- `node --test`：**22/22 通過**（含本次新增/更新：異常大值忽略、topic `+` 與控制字元、
  broker URL 帳密拒絕、CSV 跳脫與公式注入防護）。
- `node --check assets/js/app.js`、`assets/js/config.js`：通過。
- 本機 HTTP server 檢查：`/`、`index.html`、`assets/css/style.css`、
  `assets/js/config.js`、`assets/js/app.js` 皆 200，相對路徑正確。
- 校正數據以 CSV 重算，係數/R²/RMSE 與文件一致（見上表）。
- 韌體靜態檢查：兩支韌體以 stub 標頭做 `g++ -fsyntax-only` 語法檢查通過；
  括號平衡、去敏掃描通過。
  **注意：這不是 Arduino 實編譯**（本機無 ESP32 toolchain），
  函式庫 API 相容性與實際燒錄行為未驗證。

## 仍存在的限制與建議（未驗證）

### 必須實機驗證

- [ ] 兩支韌體以 Arduino IDE + ESP32 core 實際編譯與燒錄
      （含 PubSubClient、SSD1306Wire 函式庫版本相容性）。
- [ ] OLED 實際顯示：5 行版面（行距 13px）是否清晰、kV 外推 `*` 標示是否可見。
- [ ] Wi-Fi / MQTT 實連：1016d TLS 8883 連 `broker.emqx.io`、網頁 WSS 訂閱收到資料、
      斷線重連行為（本次改過重連邏輯，務必實測 AP 關閉與 broker 不通情境）。
- [ ] ADC 實測：已知電壓輸入下 Vpp/Offset 是否正確、11dB 衰減實際量程與非線性。
- [ ] 校正重複量測：補重複量測與條件紀錄後更新係數（三處同步），
      設計見 `calibration-analysis.md`。

### 已知限制（文件已揭露）

- `setInsecure()` 只加密不驗證 broker 憑證；正式版應改 CA 憑證驗證（程式已加警告註解）。
- 公開 broker + 公開 topic：任何人可訂閱與 publish 假資料；正式使用改專屬 topic 或自架 broker。
- 一般版韌體 MQTT 為明文 TCP 1883；論文版為 TLS 8883。
- MQTT.js 以 unpkg 最新版載入、未鎖版本與 SRI；上游改版可能影響網頁，
  建議日後鎖定已實測版本或改為本地檔案。
- 校正僅 n=13、無重複量測；kV 換算在 Offset 0.91–2.51 V 外為外推，介面已標示。
- 取樣率約 2 kS/s（1016d），高頻訊號混疊與 Vpp 適用頻寬需在論文中說明。
- TL071 前端電路細節（增益、偏壓、探頭幾何）仍待補文件。
