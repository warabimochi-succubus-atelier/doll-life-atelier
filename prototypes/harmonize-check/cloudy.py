"""曇りの色合わせの初めの値を、blend-check の試作（白い服を基準に合わせた結果）に合わせて求める。

試作はドールを台形に直して置くので、画素の位置がずれる。そこで画素どうしではなく、ドールの所の
明るさと色の分かれ方（赤・緑・青と明るさの、1〜99% の分位点）が一番近くなる値を求める。

使い方（harmonize.py と同じ Python）:
  python cloudy.py ..\\blend-check\\scenes\\*.json --photos 写真のフォルダ --out 出力フォルダ [--try 明るさ コントラスト 色温度 彩度]

書き出すもの: cloudy-compare.jpg（行は背景、列は ただ置いた／今の値／--try の値／試作）
"""
import argparse
import json
import os

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

import harmonize as H

Q = torch.linspace(0.01, 0.99, 50)


def spread(x):
    """色の分かれ方：赤・緑・青・明るさ・彩りの分位点"""
    l = (x * torch.tensor(H.LUMA)).sum(-1)
    c = x.max(-1).values - x.min(-1).values
    return torch.stack([torch.quantile(v, Q) for v in (x[:, 0], x[:, 1], x[:, 2], l, c)])


def fit(before, target):
    a, t = torch.tensor(before / 255), spread(torch.tensor(target / 255))
    v = torch.zeros(4, requires_grad=True)
    opt = torch.optim.Adam([v], lr=2)
    for _ in range(300):
        opt.zero_grad()
        loss = ((spread(H.adjust(a, v)) - t) ** 2).mean()
        loss.backward()
        opt.step()
        with torch.no_grad():
            v.clamp_(-100, 100)
    return v.detach().numpy()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("scenes", nargs="+")
    p.add_argument("--photos", required=True)
    p.add_argument("--out", default=".")
    p.add_argument("--try", dest="cand", nargs=4, type=float)
    a = p.parse_args()
    cut = Image.open(os.path.join(a.photos, "doll_cutout.png")).convert("RGBA")
    font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 13)
    rows, found = [], []
    for path in a.scenes:
        name = os.path.splitext(os.path.basename(path))[0]
        sc = json.load(open(path, encoding="utf-8"))
        bg = ImageOps.exif_transpose(Image.open(os.path.join(a.photos, sc["background"]))).convert("RGB")
        comp, mask, box = H.place(bg, cut, sc["foot"], sc["height"])
        e = np.asarray(ImageOps.exif_transpose(Image.open(os.path.join(a.photos, f"expected_{name}.jpg"))).convert("RGB").resize(bg.size))
        # 試作のドールの所：ずれても中に入るよう、縁を削る
        core = np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(25)), np.float32) / 255 > 0.99
        v = fit(comp[core][::5].astype(np.float32), e[core][::5].astype(np.float32))
        found.append(v)
        print(f"{name}：明るさ {v[0]:+.0f} コントラスト {v[1]:+.0f} 色温度 {v[2]:+.0f} 彩度 {v[3]:+.0f}")
        cols = [("ただ置いた", comp), ("今の値 " + " ".join(f"{x:+.0f}" for x in H.CLOUDY), H.apply_values(comp, mask, H.CLOUDY))]
        if a.cand:
            cols.append(("新しい値 " + " ".join(f"{x:+.0f}" for x in a.cand), H.apply_values(comp, mask, a.cand)))
        cols.append(("blend-check の試作", e))
        x0, y0, x1, y1 = box
        crop = (x0, y0, x1, y0 + round((y1 - y0) * 0.5))
        rows.append((name, cols, crop))
    m = np.median(found, 0)
    print(f"中央値：明るさ {m[0]:+.0f} コントラスト {m[1]:+.0f} 色温度 {m[2]:+.0f} 彩度 {m[3]:+.0f}")
    cw = 300
    ch = round(cw * (rows[0][2][3] - rows[0][2][1]) / (rows[0][2][2] - rows[0][2][0]))
    sheet = Image.new("RGB", (80 + cw * len(rows[0][1]), (ch + 24) * len(rows)), "white")
    dr = ImageDraw.Draw(sheet)
    for r, (name, cols, crop) in enumerate(rows):
        y = r * (ch + 24)
        dr.text((4, y + 30), name, fill="black", font=font)
        for c, (label, im) in enumerate(cols):
            dr.text((80 + c * cw + 4, y + 4), label, fill="black", font=font)
            sheet.paste(Image.fromarray(im).crop(crop).resize((cw, ch), Image.LANCZOS), (80 + c * cw, y + 24))
    sheet.save(os.path.join(a.out, "cloudy-compare.jpg"), quality=90)


if __name__ == "__main__":
    main()
