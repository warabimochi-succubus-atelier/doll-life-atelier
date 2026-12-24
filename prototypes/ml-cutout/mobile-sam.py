"""MobileSAM でドールを切り抜き、縁を色から決め直して、BEN2 と並べる（PC。品質と速さだけを見る）。

使い方（compare-models.py と同じ Python。モデルは models/mobile-sam/ に encoder.onnx と decoder.onnx。README.md の表）:
  python mobile-sam.py 元の写真 [元の写真 ...] --out 出力フォルダ

枠は、BEN2 の切り抜きを囲む四角を 3% 広げたもの（人が指でおおまかに囲む代わり）。列は次の順：
  元の写真、タップ1回（ドールの真ん中）、枠、枠＋縁、BEN2
書き出すもの：<名前>-sam.jpg（全体）、<名前>-sam-head.jpg（頭と髪）、<名前>-<方法>.png（切り抜き）
"""
import argparse
import importlib.util
import os
import time

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("compare_models", os.path.join(HERE, "compare-models.py"))
compare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compare)

MEAN, STD = np.array([123.675, 116.28, 103.53], np.float32), np.array([58.395, 57.12, 57.375], np.float32)


class Sam:
    def __init__(self):
        load = lambda n: ort.InferenceSession(os.path.join(HERE, "models", "mobile-sam", n), providers=["CPUExecutionProvider"])
        self.encoder, self.decoder = load("encoder.onnx"), load("decoder.onnx")

    def embed(self, photo):
        """photo（PIL）を長辺 1024 に縮め、右と下に余白を足して特徴を取る"""
        k = 1024 / max(photo.size)
        size = (round(photo.width * k), round(photo.height * k))
        x = np.zeros((1, 3, 1024, 1024), np.float32)
        x[0, :, : size[1], : size[0]] = ((np.asarray(photo.resize(size, Image.BILINEAR), np.float32) - MEAN) / STD).transpose(2, 0, 1)
        t = time.perf_counter()
        self.features = self.encoder.run(None, {self.encoder.get_inputs()[0].name: x})[0]
        self.k, self.size = k, photo.size
        return time.perf_counter() - t

    def mask(self, points, labels, multi=False):
        """points：写真の画素、labels：1 ドール・0 背景・2 と 3 は枠の左上と右下。戻り値は不透明さの元になる値（0 より大きければドール）"""
        p, l = np.array(points, np.float32) * self.k, np.array(labels, np.float32)
        if 2 not in labels:
            p, l = np.vstack([p, [[0, 0]]]), np.append(l, -1)
        feed = {"image_embeddings": self.features, "point_coords": p[None].astype(np.float32), "point_labels": l[None].astype(np.float32),
                "mask_input": np.zeros((1, 1, 256, 256), np.float32), "has_mask_input": np.zeros(1, np.float32),
                "orig_im_size": np.array([self.size[1], self.size[0]], np.float32)}
        t = time.perf_counter()
        masks, scores = self.decoder.run(None, feed)[:2]
        self.seconds = time.perf_counter() - t
        return masks[0, 1 + int(np.argmax(scores[0, 1:]))] if multi else masks[0, 0]


def blur(a, r):
    """一辺 2r+1 の平均（端は写真の中だけで平均する）"""
    for axis in (0, 1):
        n = a.shape[axis]
        c = np.concatenate([np.zeros_like(a.take([0], axis)), np.cumsum(a, axis, dtype=np.float64)], axis)
        lo, hi = np.clip(np.arange(n) - r, 0, n), np.clip(np.arange(n) + r + 1, 0, n)
        shape = [1] * a.ndim
        shape[axis] = n
        a = (c.take(hi, axis) - c.take(lo, axis)) / (hi - lo).reshape(shape)
    return a.astype(np.float32)


def refine(photo, logits, band):
    """縁の帯（幅 band 画素ずつ内と外）だけを、近くのドールの色と背景の色から決め直す"""
    image = np.asarray(photo, np.float32) / 255
    inside = (logits > 0).astype(np.float32)
    share = blur(inside, band)
    sure, out = (share > 0.999).astype(np.float32), (share < 0.001).astype(np.float32)
    fore, back = np.zeros_like(image), np.zeros_like(image)
    fw, bw = np.zeros(inside.shape, np.float32), np.zeros(inside.shape, np.float32)
    # 近い所の色ほど重くする
    for r, w in ((band * 2, 1.0), (band * 4, 0.05), (band * 10, 0.002)):
        fore += w * blur(image * sure[..., None], r)
        fw += w * blur(sure, r)
        back += w * blur(image * out[..., None], r)
        bw += w * blur(out, r)
    fore, back = fore / np.maximum(fw, 1e-6)[..., None], back / np.maximum(bw, 1e-6)[..., None]
    d = fore - back
    gap = (d * d).sum(-1)
    a = np.clip(((image - back) * d).sum(-1) / np.maximum(gap, 1e-4), 0, 1)
    # 色から決められるのは、ドールと背景の色が離れていて、その2色の混ぜ具合で画素の色を説明できる所だけ。ほかは元のマスクを使う
    left = image - (a[..., None] * fore + (1 - a[..., None]) * back)
    trust = np.clip((np.sqrt(gap) - 0.12) / 0.2, 0, 1) * np.exp(-(left * left).sum(-1) / 0.09 ** 2)
    trust = blur(trust.astype(np.float32), 2)
    a = np.clip((a - 0.12) / 0.76, 0, 1)
    # マスクのぼんやりした所（モデルが迷った所）は締める。帯の外へ行くほど色の答えを弱め、離れたごみを消す
    soft = 1 / (1 + np.exp(-np.clip(logits * 2, -30, 30)))
    a = a * np.clip(share * 6, 0, 1)
    a = trust * a + (1 - trust) * soft
    return np.where(sure > 0, 1, np.where(out > 0, 0, a)), float(trust[(sure == 0) & (out == 0)].mean())


def image_of(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255).round().astype(np.uint8))


def iou(a, b):
    a, b = np.asarray(a) > 127, np.asarray(b) > 127
    return (a & b).sum() / max(1, (a | b).sum())


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photos", nargs="+")
    p.add_argument("--out", default=".")
    p.add_argument("--max", type=int, default=2048)
    a = p.parse_args()
    font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 15)
    sam = Sam()
    for path in a.photos:
        name = os.path.splitext(os.path.basename(path))[0]
        photo = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        photo.thumbnail((a.max, a.max))
        kept = os.path.join(a.out, f"{name}-ben2-mask.png")
        if not os.path.exists(kept):
            compare.run("ben2-fp16", photo)[0].save(kept)
        ben = Image.open(kept)
        x0, y0, x1, y1 = ben.point(lambda v: 255 if v > 127 else 0).getbbox()
        m = 0.03 * max(x1 - x0, y1 - y0)
        frame = (max(0, x0 - m), max(0, y0 - m), min(photo.width, x1 + m), min(photo.height, y1 + m))
        encode = sam.embed(photo)
        inside = np.argwhere(np.asarray(ben) > 200)
        cy, cx = np.median(inside, 0)
        tap = sam.mask([[cx, cy]], [1], True)
        box = sam.mask([frame[:2], frame[2:]], [2, 3])
        t = time.perf_counter()
        fine, trust = refine(photo, box, round(max(photo.size) * 0.007))
        seconds = time.perf_counter() - t
        cuts = [("元の写真", None), ("タップ1回", image_of(tap > 0)), ("枠", image_of(1 / (1 + np.exp(-np.clip(box, -30, 30))))), ("枠＋縁の決め直し", image_of(fine)), ("BEN2", ben)]
        print(f"{name}  特徴 {encode:.2f}s  マスク {sam.seconds:.2f}s  縁 {seconds:.2f}s  BEN2 との重なり " + "  ".join(f"{n} {iou(c, ben):.3f}" for n, c in cuts[1:4]) + f"  色で決めた割合 {trust:.2f}", flush=True)
        head = (round(frame[0]), round(frame[1]), round(frame[2]), round(frame[1] + min(frame[2] - frame[0], (frame[3] - frame[1]) * 0.42)))
        for suffix, view, size in (("", tuple(map(round, frame)), (380, 620)), ("-head", head, (620, 620))):
            tiles = []
            for label, c in cuts:
                for color in ((70, 90, 75), (215, 225, 235)):
                    base = photo if c is None else Image.composite(photo, Image.new("RGB", photo.size, color), c)
                    v = base.crop(view)
                    v.thumbnail(size)
                    tiles.append((label, v))
            w, h = tiles[0][1].size
            sheet = Image.new("RGB", ((w + 6) * len(cuts), (h + 6) * 2 + 24), "white")
            for i, (label, v) in enumerate(tiles):
                sheet.paste(v, (i // 2 * (w + 6), 24 + i % 2 * (h + 6)))
                ImageDraw.Draw(sheet).text((i // 2 * (w + 6) + 4, 2), label, "black", font)
            sheet.save(os.path.join(a.out, f"{name}-sam{suffix}.jpg"), quality=90)
        for label, c in (("sam", cuts[3][1]),):
            cut = photo.copy()
            cut.putalpha(c)
            cut.save(os.path.join(a.out, f"{name}-{label}.png"))


if __name__ == "__main__":
    main()
