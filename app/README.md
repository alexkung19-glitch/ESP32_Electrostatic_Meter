# ESP32 靜電計 App（Android APK / Windows EXE）

同一套網頁程式碼三用：repo 根目錄的 `index.html` + `assets/` 同時是
網頁版、Android App（Capacitor 包裝）與 Windows App（Electron 包裝）的來源，
不需要維護三份程式碼。校正係數等設定仍在 `assets/js/config.js`。

成品下載：[GitHub Releases](https://github.com/alexkung19-glitch/ESP32_Electrostatic_Meter/releases)

## 架構

```text
index.html + assets/（repo 根目錄，網頁版）
        │  app/scripts/prepare-app.mjs 複製
        ▼
     app/www/（產物，不 commit；MQTT.js 改用本機檔案，不依賴 CDN）
        ├─ Capacitor ─▶ Android APK
        └─ Electron  ─▶ Windows EXE（portable 單檔，免安裝）
```

## 本機開發

需要 Node.js 20+。

```bash
cd app
npm install
npm run prepare     # 產生 www/
npm start           # 以 Electron 開啟桌面版
```

Android 本機建置另外需要 Android Studio / Android SDK 與 JDK 17：

```bash
cd app
npm run cap:add:android   # 產生 android/ 專案（只做一次）
npm run cap:sync          # 網頁有更新時同步
npm run cap:open:android  # 用 Android Studio 開啟後 Run / Build APK
```

## GitHub Actions 建置與發布

本機沒有 Android SDK / Windows 環境也能出成品：由
[`.github/workflows/build-apps.yml`](../.github/workflows/build-apps.yml) 建置。

- 手動觸發：GitHub repo → Actions → 「Build APK and EXE」→ Run workflow，
  填版本號（例如 `v0.1.0`）。
- 或推送 tag：`git tag v0.1.0 && git push origin v0.1.0`。
- 流程：ubuntu 建 debug APK、windows 建 portable EXE，
  最後自動建立 Release 並附上
  `Esp32ElectrostaticMeter-<version>.apk` 與 `.exe`。

版本更新：改 `app/package.json` 的 `version`，再用新版本號觸發 workflow。

## 簽章與安裝提醒

- **APK 是 debug 簽章**：可直接安裝測試，安裝時需允許「安裝未知來源應用程式」。
  正式上架 Google Play 需建立 release keystore，改用 `assembleRelease` 並妥善保管金鑰
  （不要 commit 到 repo）。
- **EXE 未做程式碼簽章**：Windows SmartScreen 可能跳警告，
  點「其他資訊 → 仍要執行」即可。正式散布建議購買程式碼簽章憑證。
- App 仍需要網路連到 MQTT broker（預設 `broker.emqx.io`）才能收到即時資料；
  沒有硬體時可用內建「示範模式」。
- 圖示 `app/assets/icon.png`（512×512）由 `app/scripts/generate-icon.py` 在 CI 建置時產生，不進版控；Android 圖示由 Capacitor 預設圖示產生，
  若要換成同一張圖，可用 `@capacitor/assets` 產生各尺寸後再建置。
