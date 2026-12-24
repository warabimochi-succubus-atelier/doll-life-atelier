"""枠なしで切り抜けるかを試す：U2-NetP でドールの場所を見つけ、MODNet で縁を取る（間に MobileSAM を挟む形も試す）。

使い方: python auto-modnet.py 元の写真=お手本の切り抜き.png [...] --masks quantized.py の出力フォルダ（u2netp と modnet-fp16） --out 出力フォルダ
列：元の写真、U2-NetP、MODNet、U2-NetP＋MODNet、U2-NetP の枠→MobileSAM＋MODNet、お手本
"""
import argparse
import importlib.util
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("sam_modnet", os.path.join(HERE, "sam-modnet.py"))
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)
ms = sm.ms

p = argparse.ArgumentParser()
p.add_argument("pairs", nargs="+")
p.add_argument("--masks", required=True)
p.add_argument("--out", default=".")
a = p.parse_args()
sam, W, rows, scores = ms.Sam(), 260, [], []
for pair in a.pairs:
    path, guide = pair.split("=")
    name = os.path.splitext(os.path.basename(path))[0]
    photo = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    photo.thumbnail((2048, 2048))
    best = Image.open(guide).getchannel("A").resize(photo.size)
    u2, mod = (Image.open(os.path.join(a.masks, f"{name}-{m}-mask.png")).resize(photo.size) for m in ("u2netp", "modnet-fp16"))
    alpha = np.asarray(mod, np.float32) / 255
    r = round(max(photo.size) * 0.012)
    place = (np.asarray(u2) > 127).astype(np.float32)
    # U2-NetP は粗いので、広めに許し、内側を埋めない
    first = ms.image_of(alpha * np.clip(ms.blur(place, r * 2) * 8, 0, 1))
    x0, y0, x1, y1 = u2.point(lambda v: 255 * (v > 127)).getbbox() or (0, 0) + photo.size
    m = 0.03 * max(x1 - x0, y1 - y0)
    sam.embed(photo)
    logits = sam.mask([(max(0, x0 - m), max(0, y0 - m)), (min(photo.width, x1 + m), min(photo.height, y1 + m))], [2, 3])
    second = ms.image_of(sm.combine(logits, alpha, r))
    cuts = [u2, mod, first, second, best]
    scores.append([ms.iou(c, best) for c in cuts[:4]])
    print(name, "  U2-NetP %.3f  MODNet %.3f  U2-NetP＋MODNet %.3f  U2-NetP→MobileSAM＋MODNet %.3f" % tuple(scores[-1]), flush=True)
    rows.append([i.resize((W, round(photo.height * W / photo.width)), Image.LANCZOS) for i in [photo] + [Image.composite(photo, Image.new("RGB", photo.size, (205, 220, 235)), c) for c in cuts]])
s = np.array(scores)
print("平均", s.mean(0).round(3), "最低", s.min(0).round(3), "0.95 以上", (s >= 0.95).sum(0))
half = (len(rows) + 1) // 2
hs = [sum(r[0].height + 6 for r in part) for part in (rows[:half], rows[half:])]
sheet = Image.new("RGB", ((W + 6) * 12 + 20, 28 + max(hs)), "white")
font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 15)
for k, part in enumerate((rows[:half], rows[half:])):
    left, y = k * ((W + 6) * 6 + 20), 28
    for i, label in enumerate(["元の写真", "U2-NetP", "MODNet", "U2-NetP＋MODNet", "U2→MobileSAM＋MODNet", "お手本"]):
        ImageDraw.Draw(sheet).text((left + i * (W + 6) + 4, 3), label, "black", font)
    for r in part:
        for i, im in enumerate(r):
            sheet.paste(im, (left + i * (W + 6), y))
        y += r[0].height + 6
sheet.save(os.path.join(a.out, "auto-modnet.jpg"), quality=88)
