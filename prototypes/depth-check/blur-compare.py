"""距離に応じた背景ぼかし（本体 0.25.0）と、奥行きの推定を使ったぼかしを、同じ背景で並べて見る。

使い方（depth.py と同じ Python が要る）:
  python blur-compare.py 背景写真.jpg --foot X Y --horizon Y --height H [--strength 50] [--out 出力フォルダ]

--foot・--horizon・--height は、写真の幅・高さに対する 0〜1（--height はドールの高さ）。
試作 blend-check の scenes/*.json と同じ値を使える。

並べるもの（上は全体、下はドールの後ろあたりを拡大）:
  1. 地面の式だけ（今の本体で、くっきり残す所を塗らないとき）
  2. 地面の式 ＋ 奥行きから決めた「くっきり残す」所（短い辺 518）
  3. 同じ（短い辺 364。iPhone で速い大きさ）
  4. 奥行きの推定だけでぼかしの割合を決める（518。地面の式を使わない）
"""
import argparse
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

import depth as D

LEVELS = [0, 0.25, 0.5, 0.75, 1]  # 本体と同じ段（無限遠の 0・1/4・1/2・3/4・1）


def staged_blur(photo, ratio, sigma):
    """本体と同じく、段ごとにぼかした背景を作り、割合が段の間なら隣り合う2段の間で直線的に変える"""
    stack = [np.asarray(photo, np.float32)]
    for k in LEVELS[1:]:
        stack.append(np.asarray(photo.filter(ImageFilter.GaussianBlur(sigma * k)), np.float32))
    out = np.zeros_like(stack[0])
    pos = np.clip(ratio, 0, 1) * (len(LEVELS) - 1)
    for i, im in enumerate(stack):
        w = np.clip(1 - np.abs(pos - i), 0, 1)
        out += im * w[..., None]
    return out


def ground_ratio(h, w, foot_y, horizon):
    """本体の地面の式。水平に構えたカメラなら t は (y − 地平線) に比例する"""
    ys = (np.arange(h) / (h - 1))[:, None]
    s = np.clip((ys - horizon) / (foot_y - horizon), 0, None)
    return np.broadcast_to(np.minimum(1, np.abs(1 - s)), (h, w)), np.broadcast_to(s, (h, w))


def depth_at(photo, model, side, foot):
    D.SIDE = side
    d, _, seconds = D.infer(model, photo)
    h, w = d.shape
    fx, fy = int(foot[0] * (w - 1)), int(foot[1] * (h - 1))
    r = d / float(np.median(d[max(0, fy - 3):fy + 4, max(0, fx - 3):fx + 4]))
    return r, seconds


def upscale(a, size):
    return np.asarray(Image.fromarray(a.astype(np.float32), "F").resize(size, Image.BILINEAR), np.float32)


def keep_mask(r, foot, horizon):
    """depth.py の「地面から立っている物」（ドールの距離の 4 倍まで）。縁は少しぼかす"""
    h, w = r.shape
    _, ground = ground_ratio(h, w, foot[1], horizon)
    same = (r > 1 / D.BAND) & (r < D.BAND)
    stand = (r > np.maximum(ground * D.STAND, 1 / D.FAR)) & ~same
    # 足元と同じくらいの距離で、地面より高く立っている所も残す（ドールのすぐ後ろの草）
    stand |= same & (r > ground * D.STAND)
    m = Image.fromarray((stand * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1))
    return np.asarray(m, np.float32) / 255


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photo")
    p.add_argument("--foot", nargs=2, type=float, required=True)
    p.add_argument("--horizon", type=float, required=True)
    p.add_argument("--height", type=float, required=True)
    p.add_argument("--strength", type=float, default=50)
    p.add_argument("--model", default=os.path.join(os.path.dirname(__file__), "models", "depth-anything-v2-small.onnx"))
    p.add_argument("--out", default=".")
    a = p.parse_args()
    photo = ImageOps.exif_transpose(Image.open(a.photo)).convert("RGB")
    W, H = photo.size
    # 本体と同じ：無限遠のぼかしの標準偏差は、値 50 でドールの高さ × 0.0023
    sigma = (a.strength / 50) * 0.0023 * a.height * H
    g_ratio, _ = ground_ratio(H, W, a.foot[1], a.horizon)
    sharp = np.asarray(photo, np.float32)
    ground_only = staged_blur(photo, g_ratio, sigma)

    panels, names = [ground_only], ["地面の式だけ"]
    r518 = None
    for side in (518, 364):
        r, seconds = depth_at(photo, a.model, side, a.foot)
        if side == 518:
            r518 = r
        m = upscale(keep_mask(r, a.foot, a.horizon), (W, H))
        panels.append(ground_only * (1 - m[..., None]) + sharp * m[..., None])
        names.append(f"＋奥行きで残す {side}")
        print(f"{os.path.basename(a.photo)} 短い辺 {side}：推論 {seconds:.2f}s、残す所 {m.mean() * 100:.0f}%")
    d_ratio = np.minimum(1, np.abs(1 - np.clip(upscale(r518, (W, H)), 0, None)))
    panels.append(staged_blur(photo, d_ratio, sigma))
    names.append("奥行きだけ 518")
    print(f"  無限遠の標準偏差 {sigma:.1f}px（値 {a.strength:.0f}）")

    # 拡大：ドールの後ろあたり（足元から上へドールの高さ、幅はその 0.8 倍）
    ch = int(a.height * H)
    cw = int(ch * 0.8)
    cx, fy = int(a.foot[0] * W), int(a.foot[1] * H)
    box = (max(0, cx - cw // 2), max(0, fy - ch), min(W, cx + cw // 2), fy)
    cell = 420
    full_h = round(cell * H / W)
    crop_h = round(cell * (box[3] - box[1]) / (box[2] - box[0]))
    sheet = Image.new("RGB", (cell * 4 + 30, 28 + full_h + 10 + crop_h), "white")
    dr = ImageDraw.Draw(sheet)
    try:
        from PIL import ImageFont
        font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 16)
    except OSError:
        font = None
    for i, (im, name) in enumerate(zip(panels, names)):
        img = Image.fromarray(np.clip(im, 0, 255).astype(np.uint8))
        x = i * (cell + 10)
        dr.text((x + 4, 4), name, fill="black", font=font)
        full = img.resize((cell, full_h), Image.LANCZOS)
        fd = ImageDraw.Draw(full)
        s = cell / W
        fd.rectangle([box[0] * s, box[1] * s, box[2] * s, box[3] * s], outline="yellow", width=2)
        sheet.paste(full, (x, 28))
        sheet.paste(img.crop(box).resize((cell, crop_h), Image.LANCZOS), (x, 28 + full_h + 10))
    name = os.path.splitext(os.path.basename(a.photo))[0]
    path = os.path.join(a.out, f"{name}-blur.jpg")
    sheet.save(path, quality=92)
    print(f"  {path}")


if __name__ == "__main__":
    main()
