"""PCT-Net（合成した前景の色を背景に合わせる機械学習）で、色合わせの初めの値を推し量れるかを見る。

ドールの切り抜きを背景にただ置いた画像を PCT-Net に通し、ドールの色の変わり方を、
本体の Finish.adjust と同じ式（明るさ・コントラスト・色温度・彩度）で一番よく真似る値を求める。
アプリでは、PCT-Net の出した色をそのまま使わず、この値をスライダーの初めの値にする想定。

使い方:
  python harmonize.py 場面.json [場面.json ...] --pctnet PCT-Net のフォルダ --photos 写真のフォルダ --out 出力フォルダ

場面.json は prototypes/blend-check/scenes/ と同じ形（background、foot、height）。切り抜きは --cutout（初めは 写真のフォルダ/doll_cutout.png）。
写真のフォルダに expected_<場面>.jpg があれば、並べて見せる（blend-check の試作で手で合わせた結果）。

書き出すもの: <場面>-harmonize.jpg（列は左から ただ置いた／今（曇りの初めの値）／PCT-Net CNN／PCT-Net ViT／ViT から求めたスライダーの値で直した／blend-check の試作）
"""
import argparse
import json
import os
import sys
import time

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
WARM_GAIN = 0.15  # js/finish.js と同じ（色温度 100 で赤と青にかける倍率の変化）
CLOUDY = [0, -10, -8, -10]  # js/finish.js の曇り・雨・日陰の初めの値（明るさ・コントラスト・色温度・彩度）
LOW = 256  # PCT-Net が色の変え方を決める大きさ（学習と同じ）


def load_models(root):
    sys.path.insert(0, root)
    # 学習の記録にしか使わない tensorboard を入れずに済むよう、空の代わりを置く
    import types
    sys.modules.setdefault("torch.utils.tensorboard", types.SimpleNamespace(SummaryWriter=object))
    from iharm.inference.predictor import Predictor
    from iharm.inference.utils import load_model
    from iharm.mconfigs import ALL_MCONFIGS

    models = {}
    for kind, weights in (("CNN_pct", "PCTNet_CNN.pth"), ("ViT_pct", "PCTNet_ViT.pth")):
        net = load_model(kind, os.path.join(root, "pretrained_models", weights), verbose=False)
        p = ALL_MCONFIGS[kind]["params"]
        norm = p["input_normalization"]
        models[kind] = Predictor(net, torch.device("cpu"), use_attn=p["use_attn"], mean=norm["mean"], std=norm["std"])
    return models


def place(bg, cut, foot, height):
    """切り抜きを、高さ height（背景の高さに対する割合）にして、下の真ん中を foot に置く。ただ置いた画像と、背景の大きさの不透明さを返す"""
    al = np.asarray(cut)[..., 3]
    ys, xs = np.nonzero(al > 127)
    cut = cut.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    H = round(height * bg.height)
    cut = cut.resize((round(cut.width * H / cut.height), H), Image.LANCZOS)
    x0, y0 = round(foot[0] * bg.width - cut.width / 2), round(foot[1] * bg.height - cut.height)
    layer = Image.new("RGBA", bg.size, (0, 0, 0, 0))
    layer.paste(cut, (x0, y0))
    comp = Image.alpha_composite(bg.convert("RGBA"), layer).convert("RGB")
    return np.asarray(comp), np.asarray(layer)[..., 3].astype(np.float32) / 255, (x0, y0, x0 + cut.width, y0 + cut.height)


def harmonize(pred, comp, mask):
    small = np.asarray(Image.fromarray(comp).resize((LOW, LOW), Image.BILINEAR))
    small_mask = np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).resize((LOW, LOW), Image.BILINEAR), np.float32) / 255
    t = time.perf_counter()
    _, full = pred.predict(small, comp, small_mask, mask)
    return np.clip(full[0], 0, 255).astype(np.uint8) if full.ndim == 4 else np.clip(full, 0, 255).astype(np.uint8), time.perf_counter() - t


def adjust(rgb, v):
    """js/finish.js の adjust と同じ式（光の当たる側は除く）。rgb は 0〜1、v は [明るさ, コントラスト, 色温度, 彩度]（-100〜100）"""
    gamma = 2 ** (-v[0] / 100)
    slope = 1 + v[1] / 100 * 0.8
    warm = v[2] / 100 * WARM_GAIN
    gain = torch.stack([1 + warm, torch.ones_like(warm), 1 - warm])
    x = torch.clamp(((rgb.clamp(1e-4, 1) ** gamma - 0.5) * slope + 0.5) * gain, 0, 1)
    l = (x * torch.tensor(LUMA)).sum(-1, keepdim=True)
    return torch.clamp(l + (x - l) * (1 + v[3] / 100), 0, 1)


def fit(before, after):
    """before の色を after に一番近づける、明るさ・コントラスト・色温度・彩度の値"""
    a, b = torch.tensor(before / 255), torch.tensor(after / 255)
    v = torch.zeros(4, requires_grad=True)
    opt = torch.optim.Adam([v], lr=2)
    for _ in range(400):
        opt.zero_grad()
        loss = ((adjust(a, v) - b) ** 2).mean()
        loss.backward()
        opt.step()
        with torch.no_grad():
            v.clamp_(-100, 100)
    return v.detach().numpy()


def apply_values(img, mask, v):
    out = adjust(torch.tensor(img.astype(np.float32) / 255), torch.tensor(v, dtype=torch.float32)).numpy() * 255
    m = mask[..., None]
    return (out * m + img * (1 - m)).astype(np.uint8)


def stats(img, mask):
    px = img[mask > 0.99].astype(np.float32)
    mean = px.mean(0)
    return f"明るさ {mean @ LUMA:5.1f}  赤/青 {mean[0] / mean[2]:.3f}"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("scenes", nargs="+")
    p.add_argument("--pctnet", required=True)
    p.add_argument("--photos", required=True)
    p.add_argument("--cutout")
    p.add_argument("--out", default=".")
    a = p.parse_args()
    models = load_models(os.path.abspath(a.pctnet))
    cut = Image.open(a.cutout or os.path.join(a.photos, "doll_cutout.png")).convert("RGBA")
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/meiryo.ttc", 13)
    except OSError:
        font = None
    for path in a.scenes:
        name = os.path.splitext(os.path.basename(path))[0]
        sc = json.load(open(path, encoding="utf-8"))
        bg = ImageOps.exif_transpose(Image.open(os.path.join(a.photos, sc["background"]))).convert("RGB")
        comp, mask, box = place(bg, cut, sc["foot"], sc["height"])
        cols = [("ただ置いた", comp)]
        print(f"{name}：ただ置いた  {stats(comp, mask)}")
        now = apply_values(comp, mask, CLOUDY)
        print(f"  今（曇りの初めの値） {stats(now, mask)}")
        cols.append(("今（曇りの初めの値）", now))
        for kind, label in (("CNN_pct", "PCT-Net CNN"), ("ViT_pct", "PCT-Net ViT")):
            out, sec = harmonize(models[kind], comp, mask)
            v = fit(comp[mask > 0.99][::7], out[mask > 0.99][::7])
            print(f"  {label}（{sec:.1f}s） {stats(out, mask)}  → 明るさ {v[0]:+.0f} コントラスト {v[1]:+.0f} 色温度 {v[2]:+.0f} 彩度 {v[3]:+.0f}")
            cols.append((label, out))
        cols.append((f"ViT の値（明 {v[0]:+.0f} コ {v[1]:+.0f} 温 {v[2]:+.0f} 彩 {v[3]:+.0f}）", apply_values(comp, mask, v)))
        exp = os.path.join(a.photos, f"expected_{name}.jpg")
        if os.path.exists(exp):
            e = np.asarray(ImageOps.exif_transpose(Image.open(exp)).convert("RGB").resize(bg.size))
            # 試作は台形に直して置くので、ドールの位置が少しずれる。縁を除いた所で比べる
            core = np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(15)), np.float32) / 255
            v = fit(comp[core > 0.99][::7], e[core > 0.99][::7])
            print(f"  blend-check の試作 {stats(e, core)}  → 明るさ {v[0]:+.0f} コントラスト {v[1]:+.0f} 色温度 {v[2]:+.0f} 彩度 {v[3]:+.0f}")
            cols.append(("blend-check の試作", e))

        # ドールの周りを切り出して並べる
        x0, y0, x1, y1 = box
        pad = round((x1 - x0) * 0.25)
        crop = (max(0, x0 - pad), max(0, y0 - pad // 2), min(bg.width, x1 + pad), min(bg.height, y1 + pad // 4))
        cw = 320
        ch = round(cw * (crop[3] - crop[1]) / (crop[2] - crop[0]))
        sheet = Image.new("RGB", (cw * len(cols), ch + 24), "white")
        dr = ImageDraw.Draw(sheet)
        for i, (label, im) in enumerate(cols):
            dr.text((i * cw + 4, 4), label, fill="black", font=font)
            sheet.paste(Image.fromarray(im).crop(crop).resize((cw, ch), Image.LANCZOS), (i * cw, 24))
        os.makedirs(a.out, exist_ok=True)
        sheet.save(os.path.join(a.out, f"{name}-harmonize.jpg"), quality=90)


if __name__ == "__main__":
    main()
