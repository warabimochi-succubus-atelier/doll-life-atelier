"""切り抜きのモデルを並べて比べる（PC。品質と速さだけを見る）。

使い方（cutout.py と同じ Python）:
  python compare-models.py 元の写真 [元の写真 ...] [--models birefnet-lite-fp16,anime-seg,...] [--out 出力フォルダ]
      [--pair 元の写真=写真アプリの切り抜き.png ...]  写真アプリの切り抜きも列に並べる（位置は合わせず、切り抜きの枠で見せる）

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
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
IMAGENET = (np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32))
HALF = (np.array([0.5] * 3, np.float32), np.array([0.5] * 3, np.float32))
ZERO = (np.zeros(3, np.float32), np.ones(3, np.float32))
ORMBG = (np.array([0.5] * 3, np.float32), np.ones(3, np.float32))

# ファイル、入力の大きさ（"square" は 1024×1024、"square320"・"square512" はその大きさに伸ばす、"pad" は正方形に余白を足してから、"short512" は短辺 512・32 の倍数）、正規化、出力の扱い
MODELS = {
    "birefnet-lite-fp16": ("birefnet-lite-fp16.onnx", "square", IMAGENET, "sigmoid"),
    "anime-seg": ("anime-seg.onnx", "pad", ZERO, "prob"),
    "ormbg": ("ormbg.onnx", "square", ORMBG, "minmax"),
    "modnet-fp16": ("modnet-fp16.onnx", "short512", HALF, "prob"),
    "ben2-fp16": ("ben2-fp16.onnx", "square", IMAGENET, "prob"),
    "ben2-512": ("ben2-512-fp16.onnx", "square512", IMAGENET, "prob"),  # ben2-export.py で作る
    "ben2-512-int4": ("ben2-512-int4.onnx", "square512", IMAGENET, "prob"),  # ben2-small.py で作る
    "ben2-1024": ("ben2-1024-fp16.onnx", "square", IMAGENET, "prob"),  # 同じ（作り方の確認用）
    "ben2-int8": ("ben2-int8.onnx", "square", IMAGENET, "minmax"),
    "ben2-int4": ("ben2-int4.onnx", "square", IMAGENET, "minmax"),
    "rmbg14-fp16": ("rmbg14-fp16.onnx", "square", ORMBG, "minmax"),
    "rmbg14-q8": ("rmbg14-q8.onnx", "square", ORMBG, "minmax"),
    "isnet": ("isnet.onnx", "square", ORMBG, "minmax"),
    "modnet": ("modnet.onnx", "short512", HALF, "prob"),
    "birefnet-lite-512": ("birefnet-lite-512-fp16.onnx", "square512", IMAGENET, "sigmoid"),
    "u2netp": ("u2netp.onnx", "square320", IMAGENET, "minmax"),
}


def prepare(photo, how):
    w, h = photo.size
    if how == "square":
        return photo.resize((1024, 1024), Image.BILINEAR), None
    if how in ("square320", "square512"):
        size = int(how[6:])
        return photo.resize((size, size), Image.BILINEAR), None
    if how == "pad":
        s = max(w, h)
        canvas = Image.new("RGB", (s, s), (0, 0, 0))
        canvas.paste(photo, ((s - w) // 2, (s - h) // 2))
        return canvas.resize((1024, 1024), Image.BILINEAR), (s, (s - w) // 2, (s - h) // 2)
    k = 512 / min(w, h)
    return photo.resize((max(32, round(w * k / 32) * 32), max(32, round(h * k / 32) * 32)), Image.BILINEAR), None


SESSIONS = {}


def run(name, photo):
    file, how, (mean, std), kind = MODELS[name]
    if name not in SESSIONS:
        SESSIONS[name] = ort.InferenceSession(os.path.join(HERE, "models", file), providers=["CPUExecutionProvider"])
    session = SESSIONS[name]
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


def on(cut, color, box, size, head=False):
    base = Image.new("RGB", cut.size, color)
    base.paste(cut, mask=cut.getchannel("A"))
    if box is None:  # 写真アプリの切り抜き：自分の不透明な所の枠で見せる
        x0, y0, x1, y1 = cut.getchannel("A").point(lambda v: 255 if v > 128 else 0).getbbox()
        pad = round(0.05 * max(x1 - x0, y1 - y0))
        x0, y0, x1, y1 = max(0, x0 - pad), max(0, y0 - pad), min(cut.width, x1 + pad), min(cut.height, y1 + pad)
        box = (x0, y0, x1, y0 + round((y1 - y0) * 0.35)) if head else (x0, y0, x1, y1)
    base = base.crop(box)
    base.thumbnail(size)
    return base


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photos", nargs="+")
    p.add_argument("--models", default=",".join(MODELS))
    p.add_argument("--max", type=int, default=2048, help="元の写真をこの長辺まで縮めてから切り抜く")
    p.add_argument("--out", default=".")
    p.add_argument("--pair", action="append", default=[], help="元の写真=写真アプリの切り抜き")
    a = p.parse_args()
    pairs = dict(x.split("=", 1) for x in a.pair)
    names = a.models.split(",")
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 14)
    except OSError:
        font = None
    for path in a.photos:
        photo = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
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
        app = None
        if path in pairs:
            app = ImageOps.exif_transpose(Image.open(pairs[path])).convert("RGBA")
            k = min(1, a.max / max(app.size))
            app = app.resize((round(app.width * k), round(app.height * k)), Image.LANCZOS)
        # ドールの所：半分以上のモデルが不透明とした所の枠（外れたモデルの切れ端で枠が広がらないように）
        votes = sum((np.asarray(c.getchannel("A")) > 128).astype(np.int32) for _, c in cuts)
        ys, xs = np.nonzero(votes * 2 >= len(cuts))
        pad = round(0.05 * max(np.ptp(xs), np.ptp(ys)))
        box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(photo.width, xs.max() + pad), min(photo.height, ys.max() + pad))
        head = (box[0], box[1], box[2], box[1] + round((box[3] - box[1]) * 0.35))
        for suffix, crop, cell in (("models", box, (360, 520)), ("models-head", head, (420, 360))):
            cols = [("元の写真", photo.convert("RGBA"), crop)] + [(l, c, crop) for l, c in cuts]
            if app:
                cols.append(("写真アプリ", app, None))
            sheet = Image.new("RGB", (cell[0] * len(cols), (cell[1] + 22) * 2), "white")
            dr = ImageDraw.Draw(sheet)
            for i, (label, c, b) in enumerate(cols):
                dr.text((i * cell[0] + 4, 3), label, fill="black", font=font)
                for j, color in enumerate([(128, 128, 128), (29, 42, 29)]):
                    sheet.paste(on(c, color, b, cell, suffix == "models-head"), (i * cell[0], 22 + j * (cell[1] + 22)))
            sheet.save(os.path.join(a.out, f"{stem}-{suffix}.jpg"), quality=90)


if __name__ == "__main__":
    main()
