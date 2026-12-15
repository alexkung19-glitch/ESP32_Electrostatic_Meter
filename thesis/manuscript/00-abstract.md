# 摘要

## 中文摘要

靜電累積與放電（electrostatic discharge, ESD）是電子製造、實驗室與一般工作環境中常見卻不易察覺的風險來源；商用靜電電壓計與電場計雖具備良好精度，但價格較高、介面封閉，且多缺乏即時遠端監控與資料匯出功能。本研究設計並實作一套以 ESP32 為核心的低成本靜電計：感測前端採用 JFET 輸入運算放大器 TL071，將靜電感測訊號轉換至 0–3.3 V 範圍後，送入 ESP32 的 GPIO36 類比數位轉換器（ADC）；韌體以 200 ms 取樣窗計算峰對峰電壓（Vpp）與取樣平均電壓（Offset），並透過 SSD1306 OLED 本地顯示，同時以 MQTT over TLS 將量測資料發布至雲端 broker。監控端採同一套程式碼跨平台部署，包含 GitHub Pages 網頁儀表板、Android APK 與 Windows EXE，支援即時趨勢、統計與 CSV 匯出。

校正方面，本研究以 13 筆 Offset（V）對輸出靜電電壓（kV）的量測數據建立線性迴歸模型，得到 Output (kV) = 1.2727 × Offset (V) − 0.1071，決定係數 R² = 0.9127，均方根誤差約 0.183 kV，Pearson 相關係數 r = 0.9554（p ≈ 3.66 × 10⁻⁷），顯示兩者具強正相關。此換算已實作於韌體與監控介面，並在超出校正範圍（Offset 0.91–2.51 V）時標示外推警告。軟體功能經自動化測試驗證（22/22 通過）；惟校正樣本數小、尚無重複量測與環境條件紀錄，韌體亦待實機燒錄與連線驗證，故本系統目前定位為教學、實驗室監測與初步靜電評估之用，量測結果不宜直接作為 ESD 防護合格判定依據。後續將補強重複量測校正、距離與溫濕度控制、ADC 非線性校正及傳輸安全機制，以提升量測可信度。

**關鍵詞**：靜電計、靜電放電、ESP32、TL071、MQTT、物聯網監控、線性校正

## Abstract

Electrostatic accumulation and discharge (ESD) pose a common yet easily overlooked risk in electronics manufacturing, laboratories, and general workplaces. Commercial electrostatic voltmeters and field meters offer good accuracy, but they are relatively expensive, closed in interface, and usually lack real-time remote monitoring and data export. This study designs and implements a low-cost electrostatic meter based on the ESP32. A TL071 JFET-input operational amplifier front end conditions the sensed signal into the 0–3.3 V range for the ESP32 ADC on GPIO36. The firmware computes the peak-to-peak voltage (Vpp) and the mean sampled voltage (Offset) over 200 ms windows, displays the results locally on an SSD1306 OLED, and publishes measurements via MQTT over TLS. A single codebase serves three monitoring clients—a GitHub Pages web dashboard, an Android APK, and a Windows EXE—supporting real-time trends, statistics, and CSV export.

For calibration, 13 paired measurements of Offset (V) and output electrostatic voltage (kV) were fitted with a linear regression model, yielding Output (kV) = 1.2727 × Offset (V) − 0.1071, with R² = 0.9127, RMSE ≈ 0.183 kV, and Pearson r = 0.9554 (p ≈ 3.66 × 10⁻⁷), indicating a strong positive correlation. The conversion is implemented in both firmware and clients, with extrapolation warnings outside the calibrated range (Offset 0.91–2.51 V). Software functions were verified by automated tests (22/22 passed). However, the calibration sample is small, repeated measurements and environmental records are not yet available, and on-device firmware verification remains pending. The system is therefore positioned for teaching, laboratory monitoring, and preliminary electrostatic assessment, rather than ESD compliance judgment. Future work includes repeated-measurement calibration, distance and humidity control, ADC nonlinearity correction, and stronger transport security.

**Keywords**: electrostatic meter, electrostatic discharge, ESP32, TL071, MQTT, IoT monitoring, linear calibration
