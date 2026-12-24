"""MobileSAM で場所を決め、MODNet で縁を取る組み合わせを試す（どちらも小さいモデル。PC）。

使い方: python sam-modnet.py 元の写真=お手本の切り抜き.png [...] --out 出力フォルダ
  お手本（BEN2 か BiRefNet_lite の切り抜き PNG）は、枠を作るのと、並べて見るのに使う。
列：元の写真、MODNet、MODNet（枠の中だけを渡す。枠は 8% 広げる）、MobileSAM（枠）、組み合わせ、お手本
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


def combine(sam, mod, r):
    """場所は MobileSAM（r 画素だけ外まで許す）、縁は MODNet。MobileSAM が内側と決めた所は埋める"""
    share = ms.blur((sam > 0).astype(np.float32), r)
    near = np.clip(share * 8, 0, 1)  # 外へ離れるほど 0
    core = np.clip((share - 0.9) * 10, 0, 1)  # 縁から離れた内側は 1
    return np.maximum(mod * near, core)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("pairs", nargs="+")
    p.add_argument("--out", default=".")
    a = p.parse_args()
    font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 17)
    sam, W = ms.Sam(), 300
    rows = []
    for pair in a.pairs:
        path, guide = pair.split("=")
        photo = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        photo.thumbnail((2048, 2048))
        best = Image.open(guide).getchannel("A").resize(photo.size)
        x0, y0, x1, y1 = best.point(lambda v: 255 * (v > 127)).getbbox()
        m = 0.03 * max(x1 - x0, y1 - y0)
        sam.embed(photo)
        logits = sam.mask([(max(0, x0 - m), max(0, y0 - m)), (min(photo.width, x1 + m), min(photo.height, y1 + m))], [2, 3])
        mod = ms.compare.run("modnet-fp16", photo)[0]
        both = ms.image_of(combine(logits, np.asarray(mod, np.float32) / 255, round(max(photo.size) * 0.012)))
        w = 0.08 * max(x1 - x0, y1 - y0)
        frame = tuple(map(round, (max(0, x0 - w), max(0, y0 - w), min(photo.width, x1 + w), min(photo.height, y1 + w))))
        inner = Image.new("L", photo.size, 0)
        inner.paste(ms.compare.run("modnet-fp16", photo.crop(frame))[0], frame[:2])
        cuts = [mod, inner, ms.image_of(logits > 0), both, best]
        name = os.path.splitext(os.path.basename(path))[0]
        print(name, "お手本との重なり  MODNet %.3f  枠の中だけ %.3f  MobileSAM %.3f  組み合わせ %.3f" % tuple(ms.iou(c, best) for c in cuts[:4]), flush=True)
        ims = [photo] + [Image.composite(photo, Image.new("RGB", photo.size, (205, 220, 235)), c) for c in cuts]
        rows.append([i.resize((W, round(photo.height * W / photo.width)), Image.LANCZOS) for i in ims])
        x = (x0, y0, x1, min(y1, y0 + round((x1 - x0) * 0.8)))
        rows.append([i.crop(x).resize((W, round((x[3] - x[1]) * W / (x[2] - x[0]))), Image.LANCZOS) for i in ims])
    sheet = Image.new("RGB", ((W + 6) * 6, 28 + sum(r[0].height + 6 for r in rows)), "white")
    for i, label in enumerate(["元の写真", "MODNet", "MODNet（枠の中だけ）", "MobileSAM（枠）", "組み合わせ", "お手本"]):
        ImageDraw.Draw(sheet).text((i * (W + 6) + 4, 3), label, "black", font)
    y = 28
    for r in rows:
        for i, im in enumerate(r):
            sheet.paste(im, (i * (W + 6), y))
        y += r[0].height + 6
    sheet.save(os.path.join(a.out, "sam-modnet.jpg"), quality=90)


if __name__ == "__main__":
    main()
