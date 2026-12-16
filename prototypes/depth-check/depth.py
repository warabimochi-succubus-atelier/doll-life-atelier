"""背景写真の奥行きを、端末内の機械学習（Depth Anything V2 Small）で推定して見る。

使い方（Python 3.13 と numpy・onnxruntime・Pillow が要る。README.md を参照）:
  python depth.py 背景写真.jpg [--foot X Y] [--horizon Y] [--model models/depth-anything-v2-small.onnx] [--out 出力フォルダ]

--foot はドールの足元の位置（写真の幅・高さに対する 0〜1）。指定すると、足元と同じくらいの
奥行きの所を緑で示す。--horizon（地平線の高さ、0〜1）も指定すると、地面から立っている物
（その高さの地面より近い物）のうち、ドールの距離の FAR 倍までの所を桃色で示す。

書き出すもの:
  <名前>-depth.png  奥行き（白いほど近い。8ビットの灰色）
  <名前>-sheet.jpg  並べた図（左から 元の写真・奥行き・足元との比べ）

出力は相対の奥行き（視差に近い。大きいほど近い）で、何 m かは分からない。足元との比べは比で見る。
"""
import argparse
import os
import time

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageOps

SIDE = 518  # 短い辺の大きさ（14 の倍数。モデルの学習と同じ）
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
BAND = 1.25  # 足元の視差の 1/1.25〜1.25 倍を「ドールと同じくらいの奥行き」とする
STAND = 1.3  # その高さの地面の視差より 1.3 倍以上大きい（近い）所を「立っている物」とする
FAR = 4  # 立っている物のうち、ドールの距離の 4 倍まで（視差が足元の 1/4 以上）を色で示す


def infer(model, photo):
    session = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    inp = session.get_inputs()[0]
    w, h = photo.size
    scale = SIDE / min(w, h)
    size = (round(w * scale / 14) * 14, round(h * scale / 14) * 14)
    x = np.asarray(photo.resize(size, Image.BICUBIC), np.float32) / 255
    x = ((x - MEAN) / STD).transpose(2, 0, 1)[None]
    if inp.type == "tensor(float16)":
        x = x.astype(np.float16)
    t = time.perf_counter()
    d = session.run(None, {inp.name: x})[0][0].astype(np.float32)
    return d, size, time.perf_counter() - t


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photo")
    p.add_argument("--foot", nargs=2, type=float)
    p.add_argument("--horizon", type=float)
    p.add_argument("--model", default=os.path.join(os.path.dirname(__file__), "models", "depth-anything-v2-small.onnx"))
    p.add_argument("--out", default=".")
    a = p.parse_args()
    photo = ImageOps.exif_transpose(Image.open(a.photo)).convert("RGB")  # 撮影情報の向きどおりに立てる
    d, size, seconds = infer(a.model, photo)
    lo, hi = np.percentile(d, 1), np.percentile(d, 99)
    gray = Image.fromarray((np.clip((d - lo) / (hi - lo), 0, 1) * 255).astype(np.uint8))
    name = os.path.splitext(os.path.basename(a.photo))[0]
    gray.resize(photo.size, Image.BILINEAR).save(os.path.join(a.out, f"{name}-depth.png"))
    print(f"{a.photo} {photo.size[0]}×{photo.size[1]}、入力 {size[0]}×{size[1]}、{os.path.basename(a.model)}、推論 {seconds:.2f}s")

    cell = (360, round(360 * photo.size[1] / photo.size[0]))
    panels = [photo.resize(cell, Image.BILINEAR), gray.convert("RGB").resize(cell, Image.BILINEAR)]
    if a.foot:
        h, w = d.shape
        fx, fy = int(a.foot[0] * (w - 1)), int(a.foot[1] * (h - 1))
        foot = float(np.median(d[max(0, fy - 3):fy + 4, max(0, fx - 3):fx + 4]))
        r = d / foot
        same, near = (r > 1 / BAND) & (r < BAND), r >= BAND
        print(f"  足元の視差 {foot:.2f}（1〜99% は {lo:.2f}〜{hi:.2f}）。ドールと同じくらい {same.mean() * 100:.0f}%、手前 {near.mean() * 100:.0f}%")
        stand = np.zeros_like(same)
        if a.horizon is not None:
            # 水平に構えたカメラなら、地面の視差は (y - 地平線) に比例する。足元で 1 になるように合わせる
            ys = (np.arange(h) / (h - 1))[:, None]
            ground = np.clip((ys - a.horizon) / (a.foot[1] - a.horizon), 0, None)
            stand = (r > np.maximum(ground * STAND, 1 / FAR)) & ~same
            print(f"  地面から立っている物（ドールの距離の {FAR} 倍まで）{stand.mean() * 100:.0f}%")
        # 足元の真上の列で、視差がどう変わるか（地面なら上に行くほど小さくなる。草や物が立っていれば足元と同じくらいで続く）
        col = d[:, fx]
        steps = [f"{int(y / h * 100)}%:{col[y] / foot:.2f}" for y in range(fy, -1, -max(1, h // 12))]
        print("  足元の真上の列（高さ:足元との比）", " ".join(steps))
        tint = np.asarray(photo.resize((w, h), Image.BILINEAR), np.float32) * 0.45
        tint[same] = tint[same] * 0.6 + np.array([60, 200, 90]) * 0.55
        tint[stand] = tint[stand] * 0.6 + np.array([220, 80, 200]) * 0.55
        over = Image.fromarray(np.clip(tint, 0, 255).astype(np.uint8)).resize(cell, Image.BILINEAR)
        dr = ImageDraw.Draw(over)
        cx, cy = a.foot[0] * cell[0], a.foot[1] * cell[1]
        dr.ellipse((cx - 6, cy - 6, cx + 6, cy + 6), outline="white", width=2)
        panels.append(over)
    sheet = Image.new("RGB", (cell[0] * len(panels) + 10 * (len(panels) - 1), cell[1]), "white")
    for i, im in enumerate(panels):
        sheet.paste(im, (i * (cell[0] + 10), 0))
    sheet.save(os.path.join(a.out, f"{name}-sheet.jpg"), quality=90)


if __name__ == "__main__":
    main()
