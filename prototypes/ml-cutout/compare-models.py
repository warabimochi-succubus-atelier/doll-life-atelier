"""切り抜きのモデルを並べて比べる（PC。品質と速さだけを見る）。

使い方（cutout.py と同じ Python）:
  python compare-models.py 元の写真 [元の写真 ...] [--models birefnet-lite-fp16,anime-seg,...] [--out 出力フォルダ]

モデルは models/ に置く（README.md の表）。書き出すもの：
  <名前>-models.jpg   上の段はグレー、下の段は暗い緑の下地。列は 元の写真とモデルの順
  <名前>-models-head.jpg  頭と髪の拡大（切り抜きの上 35%）
  <名前>-<モデル>.png  切り抜き（元の写真の大きさ）
"""
import argparse
import os
import time

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
IMAGENET = (np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32))
HALF = (np.array([0.5] * 3, np.float32), np.array([0.5] * 3, np.float32))
ZERO = (np.zeros(3, np.float32), np.ones(3, np.float32))
ORMBG = (np.array([0.5] * 3, np.float32), np.ones(3, np.float32))

# ファイル、入力の大きさ（"square" は 1024×1024 に伸ばす、"pad" は正方形に余白を足してから、"short512" は短辺 512・32 の倍数）、正規化、出力の扱い
MODELS = {
    "birefnet-lite-fp16": ("birefnet-lite-fp16.onnx", "square", IMAGENET, "sigmoid"),
    "anime-seg": ("anime-seg.onnx", "pad", ZERO, "prob"),
    "ormbg": ("ormbg.onnx", "square", ORMBG, "minmax"),
    "modnet-fp16": ("modnet-fp16.onnx", "short512", HALF, "prob"),
    "ben2-fp16": ("ben2-fp16.onnx", "square", IMAGENET, "prob"),
}


def prepare(photo, how):
    w, h = photo.size
    if how == "square":
        return photo.resize((1024, 1024), Image.BILINEAR), None
    if how == "pad":
        s = max(w, h)
        canvas = Image.new("RGB", (s, s), (0, 0, 0))
        canvas.paste(photo, ((s - w) // 2, (s - h) // 2))
        return canvas.resize((1024, 1024), Image.BILINEAR), (s, (s - w) // 2, (s - h) // 2)
    k = 512 / min(w, h)
    return photo.resize((max(32, round(w * k / 32) * 32), max(32, round(h * k / 32) * 32)), Image.BILINEAR), None


def run(name, photo):
    file, how, (mean, std), kind = MODELS[name]
    session = ort.InferenceSession(os.path.join(HERE, "models", file), providers=["CPUExecutionProvider"])
    inp = session.get_inputs()[0]
    img, pad = prepare(photo, how)
    x = ((np.asarray(img, np.float32) / 255 - mean) / std).transpose(2, 0, 1)[None]
    if inp.type == "tensor(float16)":
        x = x.astype(np.float16)
    t = time.perf_counter()
    out = session.run(None, {inp.name: x})
    seconds = time.perf_counter() - t
    a = (out[-1] if kind == "sigmoid" else out[0]).astype(np.float32)
    a = a.reshape(a.shape[-2:])
    if kind == "sigmoid":
        a = 1 / (1 + np.exp(-a))
    elif kind == "minmax":
        a = (a - a.min()) / max(a.max() - a.min(), 1e-6)
    a = np.clip(a, 0, 1)
    mask = Image.fromarray((a * 255).round().astype(np.uint8))
    if pad:
        s, ox, oy = pad
        mask = mask.resize((s, s), Image.BICUBIC).crop((ox, oy, ox + photo.width, oy + photo.height))
    else:
        mask = mask.resize(photo.size, Image.BICUBIC)
    return mask, seconds


def on(cut, color, box, size):
    base = Image.new("RGB", cut.size, color)
    base.paste(cut, mask=cut.getchannel("A"))
    base = base.crop(box)
    base.thumbnail(size)
    return base


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photos", nargs="+")
    p.add_argument("--models", default=",".join(MODELS))
    p.add_argument("--max", type=int, default=2048, help="元の写真をこの長辺まで縮めてから切り抜く")
    p.add_argument("--out", default=".")
    a = p.parse_args()
    names = a.models.split(",")
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 14)
    except OSError:
        font = None
    for path in a.photos:
        photo = Image.open(path).convert("RGB")
        photo.thumbnail((a.max, a.max))
        stem = os.path.splitext(os.path.basename(path))[0]
        cuts = []
        for n in names:
            mask, sec = run(n, photo)
            cut = photo.copy()
            cut.putalpha(mask)
            cut.save(os.path.join(a.out, f"{stem}-{n}.png"))
            m = np.asarray(mask)
            soft = ((m > 12) & (m < 243)).sum() / max(1, (m > 0).sum()) * 100
            print(f"{stem} {photo.size[0]}×{photo.size[1]} {n}: 推論 {sec:.1f}s、半透明の画素 {soft:.1f}%")
            cuts.append((f"{n}（{sec:.1f}s）", cut))
        # ドールの所：半分以上のモデルが不透明とした所の枠（外れたモデルの切れ端で枠が広がらないように）
        votes = sum((np.asarray(c.getchannel("A")) > 128).astype(np.int32) for _, c in cuts)
        ys, xs = np.nonzero(votes * 2 >= len(cuts))
        pad = round(0.05 * max(np.ptp(xs), np.ptp(ys)))
        box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(photo.width, xs.max() + pad), min(photo.height, ys.max() + pad))
        head = (box[0], box[1], box[2], box[1] + round((box[3] - box[1]) * 0.35))
        for suffix, crop, cell in (("models", box, (360, 520)), ("models-head", head, (420, 360))):
            cols = [("元の写真", photo.convert("RGBA"))] + cuts
            sheet = Image.new("RGB", (cell[0] * len(cols), (cell[1] + 22) * 2), "white")
            dr = ImageDraw.Draw(sheet)
            for i, (label, c) in enumerate(cols):
                dr.text((i * cell[0] + 4, 3), label, fill="black", font=font)
                for j, color in enumerate([(128, 128, 128), (29, 42, 29)]):
                    sheet.paste(on(c, color, crop, cell), (i * cell[0], 22 + j * (cell[1] + 22)))
            sheet.save(os.path.join(a.out, f"{stem}-{suffix}.jpg"), quality=90)


if __name__ == "__main__":
    main()
