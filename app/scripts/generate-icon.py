#!/usr/bin/env python3
"""產生 app/assets/icon.png（512x512，深色底 + 黃色閃電）。

圖示不進版控（二進位檔），由 CI 在建置 EXE 前執行本腳本產生；
本機要產生需先 pip install pillow。
"""
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 512
img = Image.new("RGB", (SIZE, SIZE), (17, 24, 39))  # 深藍灰底
draw = ImageDraw.Draw(img)
# 閃電多邊形（置中）
bolt = [(286, 56), (150, 292), (238, 292), (206, 456), (362, 212), (268, 212)]
draw.polygon(bolt, fill=(250, 204, 21))  # 黃色
out = Path(__file__).resolve().parent.parent / "assets" / "icon.png"
out.parent.mkdir(parents=True, exist_ok=True)
img.save(out)
print(f"icon written: {out}")
