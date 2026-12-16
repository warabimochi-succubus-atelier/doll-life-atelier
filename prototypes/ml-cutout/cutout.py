"""機械学習での切り抜きを PC で試す（品質だけを見る。ブラウザのメモリの上限がない）。

使い方（Python 3.13 と numpy・onnxruntime・Pillow が要る。README.md を参照）:
  python cutout.py 元の写真 [写真アプリの切り抜き.png] [--model models/birefnet-lite-fp16.onnx] [--out 出力フォルダ]

書き出すもの:
  <名前>-ml.png       機械学習の切り抜き（元の写真の大きさ）
  <名前>-compare.jpg  並べた比較（左から 元の写真・機械学習・写真アプリ。下地はグレーと暗い緑）
"""
import argparse
import os
import time

import numpy as np
import onnxruntime as ort
from PIL import Image

SIZE = 1024
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def run(model, photo):
    session = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    inp = session.get_inputs()[0]
    x = np.asarray(photo.resize((SIZE, SIZE), Image.BILINEAR), np.float32) / 255
    x = ((x - MEAN) / STD).transpose(2, 0, 1)[None]
    if inp.type == "tensor(float16)":
        x = x.astype(np.float16)
    t = time.perf_counter()
    out = session.run(None, {inp.name: x})[-1]
    seconds = time.perf_counter() - t
    alpha = 1 / (1 + np.exp(-out.astype(np.float32).reshape(out.shape[-2:])))
    mask = Image.fromarray((alpha * 255).round().astype(np.uint8)).resize(photo.size, Image.BICUBIC)
    return mask, seconds


def on(cut, color, size):
    base = Image.new("RGB", cut.size, color)
    base.paste(cut, mask=cut.getchannel("A"))
    base.thumbnail(size)
    return base


def stats(cut):
    a = np.asarray(cut.getchannel("A"))
    seen = a > 0
    soft = (a > 12) & (a < 243)
    ys, xs = np.nonzero(a >= 128)
    box = f"{xs.max() - xs.min() + 1}×{ys.max() - ys.min() + 1}" if len(xs) else "なし"
    return f"ドールの枠 {box}、半透明の画素 {soft.sum() / max(1, seen.sum()) * 100:.1f}%"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photo")
    p.add_argument("app", nargs="?")
    p.add_argument("--model", default=os.path.join(os.path.dirname(__file__), "models", "birefnet-lite-fp16.onnx"))
    p.add_argument("--out", default=".")
    a = p.parse_args()
    photo = Image.open(a.photo).convert("RGB")
    mask, seconds = run(a.model, photo)
    cut = photo.copy()
    cut.putalpha(mask)
    name = os.path.splitext(os.path.basename(a.photo))[0]
    cut.save(os.path.join(a.out, f"{name}-ml.png"))
    print(f"{a.photo} {photo.size[0]}×{photo.size[1]}、{os.path.basename(a.model)}、推論 {seconds:.1f}s")
    print(f"  機械学習: {stats(cut)}")
    cuts = [cut]
    if a.app:
        app = Image.open(a.app).convert("RGBA")
        print(f"  写真アプリ: {app.size[0]}×{app.size[1]}、{stats(app)}")
        cuts.append(app)
    cell = (480, 640)
    sheet = Image.new("RGB", (cell[0] * (1 + len(cuts)), cell[1] * 2), "white")
    small = photo.copy()
    small.thumbnail(cell)
    sheet.paste(small, (0, 0))
    for i, c in enumerate(cuts, 1):
        for j, color in enumerate([(128, 128, 128), (29, 42, 29)]):
            sheet.paste(on(c, color, cell), (cell[0] * i, cell[1] * j))
    sheet.save(os.path.join(a.out, f"{name}-compare.jpg"), quality=90)


if __name__ == "__main__":
    main()
