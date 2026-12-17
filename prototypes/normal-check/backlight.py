"""逆光で縁を明るくする方法を、背景に合成して比べる：今（ふくらみ ＋ ライトラップ）と、奥行きから出した面の向きで明るくするだけ（暗くしない）。

使い方（normal.py と同じ Python とモデル）:
  python backlight.py 切り抜き.png 背景.jpg [--foot X Y] [--height H] [--out 出力フォルダ]

--foot は足元の位置、--height はドールの高さ（どちらも背景の幅・高さに対する 0〜1）。
光は後ろ上から（逆光。本体の lightVector で、太陽の向き 20°・高さ 35° に当たる）。

書き出すもの: <切り抜き>-<背景>-backlight.jpg（上の段は強さ 30＝晴れの初めの値、下の段は 100。右半分はドールの上半身の拡大）
  1. 元のまま（光の当たる側を明るくしない・ライトラップなし）
  2. 今：ふくらみで明るく（暗い側も付く）＋ ライトラップ 25
  3. 奥行きの面の向きで、明るくするだけ ＋ ライトラップ 25
  4. 奥行きの面の向きで、明るくするだけ（ライトラップなし）
"""
import argparse
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

import normal as N

RIM = 0.008  # js/finish.js と同じ
WRAP = 25  # ライトラップの初めの値
RAD = math.pi / 180


def light_vector(direction, elevation):
    """js/finish.js の lightVector と同じ（x 右、y 下、z カメラの側）"""
    c = math.cos(elevation * RAD)
    return (math.sin(direction * RAD) * c, -math.sin(elevation * RAD), -math.cos(direction * RAD) * c)


def rim(alpha):
    """js/finish.js の rim と同じ：縁のすぐ内側ほど強い（0〜1）"""
    h, w = alpha.shape
    r = max(1, round(max(w, h) * RIM))
    return alpha * np.clip((1 - N.box_blur(alpha, r)) * 2, 0, 1)


def lit(rgb, n, light, side, brighten_only):
    lx, ly, lz = light
    nx, ny, nz = n
    t = nx * lx + ny * ly + (nz - 1) * lz
    if brighten_only:
        t = np.maximum(t, 0)
    k = np.maximum(0.3, 1 + side * 1.2 * t)
    return np.clip(rgb * k[..., None], 0, 255)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("cutout")
    p.add_argument("background")
    p.add_argument("--foot", nargs=2, type=float, default=[0.5, 0.95])
    p.add_argument("--height", type=float, default=0.6)
    p.add_argument("--model", default=os.path.join(os.path.dirname(__file__), "..", "depth-check", "models", "depth-anything-v2-small.onnx"))
    p.add_argument("--out", default=".")
    a = p.parse_args()
    bg = ImageOps.exif_transpose(Image.open(a.background)).convert("RGB")
    bg = bg.resize((1200, round(1200 * bg.height / bg.width)), Image.LANCZOS)
    cut = Image.open(a.cutout).convert("RGBA")
    al = np.asarray(cut)[..., 3]
    ys, xs = np.nonzero(al > 127)
    cut = cut.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    H = round(a.height * bg.height)
    cut = cut.resize((round(cut.width * H / cut.height), H), Image.LANCZOS)
    rgba = np.asarray(cut, np.float32)
    rgb, alpha = rgba[..., :3], rgba[..., 3] / 255
    x0, y0 = round(a.foot[0] * bg.width - cut.width / 2), round(a.foot[1] * bg.height - cut.height)
    base = np.asarray(bg, np.float32)

    # 奥行き：切り抜きを灰色の上に置いて推定する
    src = Image.fromarray((rgb * alpha[..., None] + 128 * (1 - alpha[..., None])).astype(np.uint8))
    d, _, _ = N.D.infer(a.model, src)
    d = np.asarray(Image.fromarray(d, "F").resize(cut.size, Image.BILINEAR), np.float32)
    depth_n, relief_n = N.from_depth(d, alpha, 0), N.relief(alpha)

    # ライトラップ：強くぼかした背景を、縁のすぐ内側に重ねる（本体は背景の長辺 × 0.005 の標準偏差）
    from PIL import ImageFilter
    wrap_bg = np.asarray(bg.filter(ImageFilter.GaussianBlur(max(bg.size) * 0.005)), np.float32)[y0:y0 + cut.height, x0:x0 + cut.width]
    edge = rim(alpha)

    light = light_vector(20, 35)

    def compose(doll, wrap):
        if wrap:
            w = (edge * wrap / 100 * 0.5)[..., None]
            doll = doll * (1 - w) + wrap_bg * w
        out = base.copy()
        region = out[y0:y0 + cut.height, x0:x0 + cut.width]
        region[:] = doll * alpha[..., None] + region * (1 - alpha[..., None])
        return out

    rows = []
    for side in (0.3, 1.0):
        s = side * 0.5  # Finish.adjust と同じ（スライダー 100 で 0.5）
        rows.append([
            compose(rgb, 0),
            compose(lit(rgb, relief_n, light, s, False), WRAP),
            compose(lit(rgb, depth_n, light, s, True), WRAP),
            compose(lit(rgb, depth_n, light, s, True), 0),
        ])
    names = ["元のまま", "今（ふくらみ＋ライトラップ）", "奥行き・明るくするだけ＋ライトラップ", "奥行き・明るくするだけ"]
    # 上半身を拡大
    zoom = (x0, y0, x0 + cut.width, y0 + round(cut.height * 0.45))
    cell_w = 300
    cell_h = round(cell_w * (zoom[3] - zoom[1]) / (zoom[2] - zoom[0]))
    head = 22
    sheet = Image.new("RGB", (cell_w * 4 + 90, (cell_h + head) * 2), "white")
    dr = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 13)
    except OSError:
        font = None
    for r, row in enumerate(rows):
        y = r * (cell_h + head)
        dr.text((4, y + head + 4), ["強さ 30", "強さ 100"][r], fill="black", font=font)
        for c, im in enumerate(row):
            x = 90 + c * cell_w
            dr.text((x + 4, y + 4), names[c], fill="black", font=font)
            sheet.paste(Image.fromarray(im.astype(np.uint8)).crop(zoom).resize((cell_w, cell_h), Image.LANCZOS), (x, y + head))
    name = f"{os.path.splitext(os.path.basename(a.cutout))[0]}-{os.path.splitext(os.path.basename(a.background))[0]}"
    path = os.path.join(a.out, f"{name}-backlight.jpg")
    sheet.save(path, quality=90)
    Image.fromarray(rows[0][2].astype(np.uint8)).save(os.path.join(a.out, f"{name}-backlight-full.jpg"), quality=88)
    print(path)


if __name__ == "__main__":
    main()
