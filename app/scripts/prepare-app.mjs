// 把 repo 根目錄的網頁（index.html + assets/）複製到 app/www/，
// 供 Electron（EXE）與 Capacitor（APK）共用同一套程式碼。
// www/ 是產物，已加入 .gitignore，不要 commit。
//
// MQTT.js：若 app/node_modules/mqtt/dist/mqtt.min.js 存在，
// 複製到 www/assets/vendor/ 並把 index.html 的 CDN 改成本機檔案，
// 這樣 App 啟動不依賴 CDN（連 MQTT broker 仍需要網路）。
// 若不存在，保留 CDN 並印出警告（先在 app/ 執行 npm install）。
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(appDir, '..');
const wwwDir = join(appDir, 'www');

if (!wwwDir.endsWith(join('app', 'www'))) {
  throw new Error(`拒絕清除非預期路徑：${wwwDir}`);
}
rmSync(wwwDir, { recursive: true, force: true });
mkdirSync(wwwDir, { recursive: true });

cpSync(join(repoRoot, 'assets'), join(wwwDir, 'assets'), { recursive: true });

let html = readFileSync(join(repoRoot, 'index.html'), 'utf8');
const mqttBundle = join(appDir, 'node_modules', 'mqtt', 'dist', 'mqtt.min.js');
if (existsSync(mqttBundle)) {
  mkdirSync(join(wwwDir, 'assets', 'vendor'), { recursive: true });
  cpSync(mqttBundle, join(wwwDir, 'assets', 'vendor', 'mqtt.min.js'));
  html = html.replace(
    /<script src="https:\/\/unpkg\.com\/mqtt[^"]*"><\/script>/,
    '<script src="assets/vendor/mqtt.min.js"></script>'
  );
  console.log('[prepare] MQTT.js 已改用本機檔案 assets/vendor/mqtt.min.js');
} else {
  console.warn('[prepare] 警告：找不到 node_modules/mqtt/dist/mqtt.min.js，' +
    '保留 CDN 載入 MQTT.js。請先在 app/ 執行 npm install 再重新 prepare。');
}
writeFileSync(join(wwwDir, 'index.html'), html);
console.log(`[prepare] 完成：${wwwDir}`);
