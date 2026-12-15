# TL071 校正分析：Offset (V) 與 Output (kV) 的關係

## 資料來源

- 原始檔：`1016d/TL071a.xlsx`（13 筆），已轉為
  [`../data/tl071a-offset-output.csv`](../data/tl071a-offset-output.csv)
  （欄位 `offset_v,output_kv`）。
- 另有一張 AI 分析截圖（`TL071a.png`，未複製進 repo）給出
  r = 0.9554、R² = 0.9127、Spearman = 0.9766、p = 3.66e-7、
  迴歸式 y = 1.2727x − 0.1071。
- 本文以 CSV **實際重算**驗證上述數值（重算結果與截圖一致，見下表）。

## 描述統計

| 變數 | n | 最小 | 最大 | 平均 | 標準差（樣本） |
| --- | --- | --- | --- | --- | --- |
| Offset x (V) | 13 | 0.91 | 2.51 | 1.583 | 0.483 |
| Output y (kV) | 13 | 1.09 | 3.04 | 1.908 | 0.644 |

## 線性迴歸與相關（重算）

```text
Output(kV) = -0.1071 + 1.2727 × Offset(V)
R² = 0.9127
RMSE = 0.183 kV（殘差標準誤 s = 0.199 kV，自由度 11）
MAE = 0.136 kV
Pearson r = 0.9554，p = 3.66e-7
Spearman ρ = 0.9766，p = 1.09e-8（重算；截圖僅給 ρ）
```

與截圖數值（r、R²、Spearman、p、迴歸係數）逐項吻合。

## 殘差表

預測值 ŷ = −0.1071 + 1.2727x，殘差 = y − ŷ（依 CSV 原始順序）。

| # | Offset x (V) | Output y (kV) | 預測 ŷ (kV) | 殘差 (kV) |
| --- | --- | --- | --- | --- |
| 1 | 1.51 | 1.78 | 1.815 | −0.035 |
| 2 | 2.02 | 2.83 | 2.464 | +0.366 |
| 3 | 2.51 | 3.04 | 3.087 | −0.047 |
| 4 | 1.72 | 1.92 | 2.082 | −0.162 |
| 5 | 1.08 | 1.49 | 1.267 | +0.223 |
| 6 | 2.02 | 2.56 | 2.464 | +0.096 |
| 7 | 1.76 | 2.19 | 2.133 | +0.057 |
| 8 | 1.68 | 1.76 | 2.031 | −0.271 |
| 9 | 1.61 | 1.59 | 1.942 | −0.352 |
| 10 | 1.00 | 1.16 | 1.166 | −0.006 |
| 11 | 0.95 | 1.09 | 1.102 | −0.012 |
| 12 | 0.91 | 1.10 | 1.051 | +0.049 |
| 13 | 1.81 | 2.29 | 2.197 | +0.094 |

## 解讀

- Offset 與 Output 呈**強正相關**（r = 0.96、ρ = 0.98），線性模型可解釋約 91% 的變異。
- **Offset 每增加 1 V，Output 約增加 1.27 kV**（斜率 1.2727 kV/V）。
- 截距 −0.107 kV 接近 0，表示 Offset ≈ 0 時輸出約為 0，物理上合理；
  但截距是外推結果（資料最小 x = 0.91 V），不宜過度解讀。
- 典型預測誤差約 **0.18 kV（RMSE）**，相對量測範圍（1.09–3.04 kV）約 6–17%，
  適合作為初步換算，但還不足以宣稱高精度量測。
- Spearman（0.977）高於 Pearson（0.955），顯示單調關係很強，
  但可能有輕微非線性或個別點拉開線性關係（見殘差 #2、#9）。

## 限制

- **n = 13 很小**，且沒有重複量測，無法分離「隨機誤差」與「模型不合」，
  也無法估計同一條件下的重複性（repeatability）。
- **無實驗條件紀錄**：感測距離、溫濕度、待測物/電極幾何、儀器設定等皆未記錄，
  無法確認 13 筆是否在相同條件下取得，論文中難以追溯與重現。
- **同 x 不同 y**：Offset = 2.02 V 有兩筆，Output 分別為 2.83 與 2.56 kV，
  差 0.27 kV（約為 RMSE 的 1.5 倍），提示量測噪聲或未記錄的條件差異不可忽略。
- **不可外推**：公式僅在 Offset 約 **0.91–2.51 V**（Output 約 1.09–3.04 kV）範圍內有數據支持；
  範圍外（尤其接近 0 或超過 2.51 V）需另行校正，不可直接套用。
- **kV 換算已實作**：公式已寫入網頁（`assets/js/config.js` 的 `calibration`，
  kV 卡片顯示並標示外推、CSV 含 `output_kv`）、一般版韌體
  （`firmware/esp32_afg_monitor/`）與論文版 1016d（payload 新增 `output_kv`、
  OLED/Serial 顯示 kV，超出範圍標示）。原始 V 值仍保留。
  更新係數時三處（網頁 config、兩支韌體常數）必須同步。
- p 值很小只表示「相關不為零」證據強，不代表預測精度高或因果關係；
  精度應以 RMSE / 預測區間呈現。

## 建議的後續校正實驗設計

1. **固定並記錄條件**：感測距離、角度、溫濕度、待測電壓源設定、暖機時間，
   每筆數據附條件欄位（建議 CSV 欄位：`date, offset_v, output_kv, distance_cm, temp_c, humidity_pct, repeat_id, note`）。
2. **多水準 + 重複量測**：例如 8–10 個電壓水準（涵蓋預期使用範圍、含低端接近 0），
   每水準至少重複 5 次、隨機順序量測，以估計重複性與純誤差。
3. **參考儀器**：Output 以校正過的靜電電壓表/高壓探棒為參考，記錄其型號與不確定度。
4. **分析**：除線性迴歸外，檢查殘差圖是否呈系統性彎曲（必要時比較二次模型），
   報告斜率/截距的信賴區間、RMSE 與 95% 預測區間，並以留一法（LOOCV）估計泛化誤差。
5. **驗證集**：另取一組獨立量測（不同日期）驗證公式，不要只用同一批數據自評。
6. **實作與標示**（已完成）：公式已寫入網頁/韌體，顯示換算 kV 的同時標示
   「校正範圍 Offset 0.91–2.51 V，超出範圍僅供參考」；
   重新校正後更新係數時，同步修改網頁 `config.js` 與兩支韌體常數。

## 可重現分析（Python，標準函式庫）

以下片段只用標準函式庫即可重算迴歸、R²、RMSE、Pearson 與 Spearman；
p 值需 `scipy`（`scipy.stats.pearsonr / spearmanr`），未安裝時可略過。

```python
import csv, math, pathlib

path = pathlib.Path(__file__).parent.parent / "data" / "tl071a-offset-output.csv"
rows = list(csv.DictReader(path.open()))
xs = [float(r["offset_v"]) for r in rows]
ys = [float(r["output_kv"]) for r in rows]
n = len(xs)
mx, my = sum(xs) / n, sum(ys) / n
sxx = sum((x - mx) ** 2 for x in xs)
sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
syy = sum((y - my) ** 2 for y in ys)
b = sxy / sxx                 # 斜率
a = my - b * mx               # 截距
resid = [y - (a + b * x) for x, y in zip(xs, ys)]
sse = sum(r * r for r in resid)
r2 = 1 - sse / syy
rmse = math.sqrt(sse / n)
pearson = sxy / math.sqrt(sxx * syy)

def ranks(v):                 # 平均名次（處理同值）
    order = sorted(range(len(v)), key=lambda i: v[i])
    out, i = [0.0] * len(v), 0
    while i < len(v):
        j = i
        while j + 1 < len(v) and v[order[j + 1]] == v[order[i]]:
            j += 1
        for k in range(i, j + 1):
            out[order[k]] = (i + j) / 2 + 1
        i = j + 1
    return out

rx, ry = ranks(xs), ranks(ys)
mrx, mry = sum(rx) / n, sum(ry) / n
spearman = (sum((x - mrx) * (y - mry) for x, y in zip(rx, ry))
            / math.sqrt(sum((x - mrx) ** 2 for x in rx)
                        * sum((y - mry) ** 2 for y in ry)))

print(f"n={n}  y = {a:.4f} + {b:.4f}x  R2={r2:.4f}  RMSE={rmse:.3f} kV")
print(f"Pearson r={pearson:.4f}  Spearman rho={spearman:.4f}")
# p 值（需 scipy）：from scipy import stats; stats.pearsonr(xs, ys); stats.spearmanr(xs, ys)
```
