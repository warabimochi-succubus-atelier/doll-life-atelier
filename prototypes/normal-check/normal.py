"""ドールの面の向きを、奥行きの推定（Depth Anything V2 Small）から計算し、今の陰影（Finish.relief）と比べる。

使い方（prototypes/depth-check と同じ Python と、同じモデルを使う）:
  python normal.py 切り抜き.png [--photo 元の写真.jpg] [--model ../depth-check/models/depth-anything-v2-small.onnx] [--out 出力フォルダ]

切り抜き.png は不透明さのある PNG（写真アプリの切り抜きなど）。--photo を渡すと、その写真（切り抜きと同じ大きさ）の
奥行きを推定し、切り抜きの所だけを使う（背景があるほうが、奥行きの推定に手がかりが多い）。渡さなければ、切り抜きを灰色の上に置いて推定する。

書き出すもの: <名前>-normal.jpg
  1 行目：面の向き（左から 今の陰影の元＝不透明さをぼかしたふくらみ、奥行きから、奥行きから・細かい所をならしたもの、
          奥行きから・重なった所の段差を除いたもの）。
          色は向き（赤＝右、緑＝上、青＝カメラの方）
  2〜4 行目：同じ面の向きで、光の当たる側を明るくしたもの（光：左上から、右から、後ろ上から＝逆光）。本体の Finish.adjust と同じ式で、強さ 100
"""
import argparse
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "depth-check"))
import depth as D  # noqa: E402

RELIEF = 0.04  # js/finish.js と同じ（ふくらみを作るぼかしの幅。切り抜きの長辺に対する割合）
WORK = 768  # 計算する大きさ（長辺）
TILT = 2.0  # 奥行きの傾きを面の向きにする強さ。切り抜きの中の傾きの 95% がこの値になるように合わせる（約 63°）
LIGHTS = [("左上から", (-0.6, -0.5, 0.62)), ("右から", (0.95, -0.2, 0.2)), ("後ろ上から（逆光）", (0.3, -0.5, -0.8))]


def box_blur(a, r):
    """本体の Finish.blur（幅 r の平均を3回）と同じくらいのぼかし"""
    a = a.astype(np.float32)
    for _ in range(3):
        for axis in (0, 1):
            p = np.pad(a, [(r + 1, r) if i == axis else (0, 0) for i in range(2)], mode="edge")
            c = np.cumsum(p, axis=axis, dtype=np.float64)
            n = a.shape[axis]
            hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
            lo = np.take(c, np.arange(0, n), axis=axis)
            a = ((hi - lo) / (2 * r + 1)).astype(np.float32)
    return a


def normals(h, k):
    """高さ h（大きいほどカメラに近い）の傾きから面の向き。x は右、y は下、z はカメラの側"""
    gy, gx = np.gradient(h)
    a, b = -gx * k, -gy * k
    n = np.sqrt(a * a + b * b + 1)
    return a / n, b / n, 1 / n


def relief(alpha):
    """js/finish.js の relief と同じ：不透明さをぼかしたふくらみ"""
    h, w = alpha.shape
    r = max(2, round(max(w, h) * RELIEF))
    return normals(box_blur(alpha, r), r * 2.5)


def from_depth(d, alpha, smooth, steps=False):
    """奥行き（視差）の傾きから。切り抜きの外は使わない。smooth は細かい所をならす幅（画素）"""
    inside = alpha > 0.5
    # 切り抜きの外の値が縁の傾きに入らないように、外を近い中の値で埋める（重み付きのぼかしで、だんだん広げる）
    m = inside.astype(np.float32)
    fill = np.where(inside, d, 0).astype(np.float32)
    for r in (2, 4, 8, 16, 32):
        w = box_blur(m, r)
        spread = box_blur(fill * m, r) / np.maximum(w, 1e-6)
        fill = np.where(m > 0, fill, np.where(w > 1e-4, spread, 0))
        m = np.maximum(m, (w > 1e-4).astype(np.float32))
    if smooth:
        fill = box_blur(fill, smooth)
    gy, gx = np.gradient(fill)
    # 強さは、縁から離れた中の所で決める（縁の段差に引っ張られないように）
    core = box_blur(inside.astype(np.float32), 4) > 0.99
    g = np.hypot(gx, gy)[core]
    k = TILT / max(np.percentile(g, 95), 1e-6)
    if steps:
        # 重なった所の段差（前髪と顔、髪と肩、あごと首）は面の傾きではないので、急すぎる傾きは 0 にし、少しならす
        mag = np.hypot(gx, gy)
        cut = np.percentile(mag[core], 85)
        keep = (mag < cut).astype(np.float32)
        gx, gy = box_blur(gx * keep, 2), box_blur(gy * keep, 2)
        a, b = -gx * k, -gy * k
        n = np.sqrt(a * a + b * b + 1)
        return a / n, b / n, 1 / n
    return normals(fill, k)


def shade(rgb, alpha, n, light, side=0.5):
    """Finish.adjust と同じ：k = max(0.3, 1 + side·1.2·(n·L − L.z))（カメラを向いた所の明るさは変えない）"""
    lx, ly, lz = light
    nx, ny, nz = n
    k = np.maximum(0.3, 1 + side * 1.2 * (nx * lx + ny * ly + (nz - 1) * lz))
    out = np.clip(rgb * k[..., None], 0, 255)
    return out * alpha[..., None] + 128 * (1 - alpha[..., None])


def show_normal(n, alpha):
    nx, ny, nz = n
    rgb = np.stack([(nx + 1) / 2, (-ny + 1) / 2, (nz + 1) / 2], -1) * 255
    return rgb * alpha[..., None] + 128 * (1 - alpha[..., None])


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cutout")
    p.add_argument("--photo")
    p.add_argument("--model", default=os.path.join(os.path.dirname(__file__), "..", "depth-check", "models", "depth-anything-v2-small.onnx"))
    p.add_argument("--side", type=int, default=518)
    p.add_argument("--out", default=".")
    a = p.parse_args()
    cut = ImageOps.exif_transpose(Image.open(a.cutout)).convert("RGBA")
    # 不透明な所を、余白を付けて切り取る
    al = np.asarray(cut, np.uint8)[..., 3]
    ys, xs = np.nonzero(al > 127)
    pad = int(0.05 * max(np.ptp(ys), np.ptp(xs)))
    bbox = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(cut.width, xs.max() + pad), min(cut.height, ys.max() + pad))
    cut = cut.crop(bbox)
    scale = WORK / max(cut.size)
    size = (round(cut.width * scale), round(cut.height * scale))
    cut = cut.resize(size, Image.LANCZOS)
    rgba = np.asarray(cut, np.float32)
    rgb, alpha = rgba[..., :3], rgba[..., 3] / 255
    if a.photo:
        src = ImageOps.exif_transpose(Image.open(a.photo)).convert("RGB").crop(bbox).resize(size, Image.LANCZOS)
    else:
        src = Image.fromarray((rgb * alpha[..., None] + 128 * (1 - alpha[..., None])).astype(np.uint8))
    D.SIDE = a.side
    d, insize, seconds = D.infer(a.model, src)
    d = np.asarray(Image.fromarray(d, "F").resize(size, Image.BILINEAR), np.float32)
    print(f"{os.path.basename(a.cutout)}：入力 {insize[0]}×{insize[1]}、推論 {seconds:.2f}s、{'写真' if a.photo else '灰色の上'}で推定")

    cols = [("今（ふくらみ）", relief(alpha)), ("奥行きから", from_depth(d, alpha, 0)), ("奥行きから・ならす", from_depth(d, alpha, 6)), ("奥行きから・段差を除く", from_depth(d, alpha, 0, steps=True))]
    rows = [[show_normal(n, alpha) for _, n in cols]]
    for _, light in LIGHTS:
        rows.append([shade(rgb, alpha, n, light) for _, n in cols])
    cell = (300, round(300 * size[1] / size[0]))
    head = 24
    sheet = Image.new("RGB", (cell[0] * len(cols) + 110, (cell[1] + head) * len(rows)), "white")
    dr = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 14)
    except OSError:
        font = None
    labels = ["面の向き"] + [n for n, _ in LIGHTS]
    for r, row in enumerate(rows):
        y = r * (cell[1] + head)
        dr.text((4, y + head + 4), labels[r], fill="black", font=font)
        for c, im in enumerate(row):
            x = 110 + c * cell[0]
            if r == 0:
                dr.text((x + 4, y + 4), cols[c][0], fill="black", font=font)
            sheet.paste(Image.fromarray(np.clip(im, 0, 255).astype(np.uint8)).resize(cell, Image.LANCZOS), (x, y + head))
    name = os.path.splitext(os.path.basename(a.cutout))[0] + ("-photo" if a.photo else "")
    path = os.path.join(a.out, f"{name}-normal.jpg")
    sheet.save(path, quality=90)
    Image.fromarray((np.clip((d - d.min()) / (np.ptp(d) or 1), 0, 1) * 255 * alpha).astype(np.uint8)).save(os.path.join(a.out, f"{name}-depth.png"))
    print(f"  {path}")


if __name__ == "__main__":
    main()
