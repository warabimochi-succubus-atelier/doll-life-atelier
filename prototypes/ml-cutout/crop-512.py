"""BiRefNet_lite の 512×512 版を試す：写真全体を渡す形と、U2-NetP が見つけた範囲だけを渡す形。

使い方: python crop-512.py 元の写真=お手本1.png=お手本2.png [...] --masks quantized.py の出力フォルダ（u2netp・modnet-fp16・modnet） --out 出力フォルダ
列：元の写真、U2-NetP＋MODNet、MODNet 32ビット、512 全体、512 範囲だけ、お手本1。1枚につき、全体と頭の拡大の2段
"""
import argparse
import importlib.util
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("mobile_sam", os.path.join(HERE, "mobile-sam.py"))
ms = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ms)
p = argparse.ArgumentParser()
p.add_argument("groups", nargs="+")
p.add_argument("--masks", required=True)
p.add_argument("--out", default=".")
a = p.parse_args()
W, font = 300, ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 16)
labels = ["U2-NetP＋MODNet", "MODNet 32ビット", "512 全体", "512 範囲だけ"]
for group in a.groups:
    path, *guides = group.split("=")
    name = os.path.splitext(os.path.basename(path))[0]
    photo = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    photo.thumbnail((2048, 2048))
    best = [Image.open(g).getchannel("A").resize(photo.size) for g in guides]
    u2, mod, mod32 = (Image.open(os.path.join(a.masks, f"{name}-{m}-mask.png")).resize(photo.size) for m in ("u2netp", "modnet-fp16", "modnet"))
    near = np.clip(ms.blur((np.asarray(u2) > 127).astype(np.float32), 2 * round(max(photo.size) * 0.012)) * 8, 0, 1)
    pair = ms.image_of(np.asarray(mod, np.float32) / 255 * near)
    x0, y0, x1, y1 = u2.point(lambda v: 255 * (v > 127)).getbbox() or (0, 0) + photo.size
    m = 0.08 * max(x1 - x0, y1 - y0)
    box = tuple(map(round, (max(0, x0 - m), max(0, y0 - m), min(photo.width, x1 + m), min(photo.height, y1 + m))))
    whole = ms.compare.run("birefnet-lite-512", photo)[0]
    part = Image.new("L", photo.size, 0)
    part.paste(ms.compare.run("birefnet-lite-512", photo.crop(box))[0], box[:2])
    cuts = [pair, mod32, whole, part]
    print(name, " ".join(f"{l} " + "/".join(f"{ms.iou(c, b):.3f}" for b in best) for l, c in zip(labels, cuts)),
          f"MODNet 16と32の差 {np.abs(np.asarray(mod, float) - np.asarray(mod32, float)).mean() / 255:.4f}", flush=True)
    x0, y0, x1, y1 = best[0].point(lambda v: 255 * (v > 127)).getbbox()
    head = (x0, y0, x1, min(y1, y0 + round((x1 - x0) * 0.75)))
    ims = [photo] + [Image.composite(photo, Image.new("RGB", photo.size, (205, 220, 235)), c) for c in cuts + best[:1]]
    rows = [[i.crop(v).resize((W, round((v[3] - v[1]) * W / (v[2] - v[0]))), Image.LANCZOS) for i in ims] for v in ((0, 0) + photo.size, head)]
    sheet = Image.new("RGB", ((W + 6) * 6, 28 + sum(r[0].height + 6 for r in rows)), "white")
    y = 28
    for i, l in enumerate(["元の写真"] + labels + ["お手本"]):
        ImageDraw.Draw(sheet).text((i * (W + 6) + 4, 3), l, "black", font)
    for r in rows:
        for i, im in enumerate(r):
            sheet.paste(im, (i * (W + 6), y))
        y += r[0].height + 6
    sheet.save(os.path.join(a.out, f"{name}-512.png"))
