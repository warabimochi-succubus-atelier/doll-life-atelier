#!/usr/bin/env python3
"""ドール合成プロトタイプ（生成AI不使用・OpenCV/numpyのみ）

  python prototypes/blend-check/compose.py prototypes/blend-check/scenes/kusa.json -o out.jpg [--naive naive.jpg]

入力: 背景写真 + 被写体を抜き出した透過PNG + 設定JSON（座標の意味は README.md 参照。写真は test-photos/blend/）
処理: 縁の掃除 -> 色合わせ -> 配置 -> 背景ぼかし -> 接地影 -> 合成
"""
import argparse, json
from pathlib import Path
import cv2
import numpy as np

PAD = 40                     # 切り抜き画像の周囲に足す余白
REF_SCALE = 0.635            # 影・ぼかしの定数を決めたときのドール倍率
LUMA = np.array([.07, .72, .21], np.float32)   # BGR順


# ---------- 小道具 ----------
def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)

def blur(x, s):
    return cv2.GaussianBlur(x, (0, 0), s)

def blur_wide(x, s):
    """大きなぼかしは1/4サイズで計算して戻す"""
    h, w = x.shape[:2]
    small = cv2.resize(x, (w // 4, h // 4), interpolation=cv2.INTER_AREA)
    return cv2.resize(blur(small, s / 4), (w, h))

def disk(r):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))

def to_lab(bgr):
    return cv2.cvtColor(np.clip(bgr, 0, 255).astype(np.float32) / 255, cv2.COLOR_BGR2LAB)

def to_linear(x):
    return (np.clip(x, 0, 255) / 255) ** 2.2

def to_srgb(x):
    return 255 * np.clip(x, 0, 1) ** (1 / 2.2)

def darken(shadow, layer):
    """影の濃さ(0-1)を重ねる"""
    return 1 - (1 - shadow) * (1 - layer)


def read_image(path, flag):
    """cv2.imread は Windows で日本語のパスを読めないので、バイト列から読む"""
    try:
        return cv2.imdecode(np.frombuffer(Path(path).read_bytes(), np.uint8), flag)
    except (FileNotFoundError, cv2.error):
        return None


# ---------- 1. 切り抜きの読み込みと縁の掃除 ----------
def load_cutout(path, erase):
    img = read_image(path, cv2.IMREAD_UNCHANGED)
    if img is None or img.ndim != 3 or img.shape[2] != 4:
        raise SystemExit(f"透過PNGを読めません: {path}")
    img = cv2.copyMakeBorder(img, PAD, PAD, PAD, PAD, cv2.BORDER_CONSTANT)
    rgb, a = img[:, :, :3].astype(np.float32), img[:, :, 3].astype(np.float32) / 255
    for poly in erase:                                   # スタンド等の除去
        m = np.zeros(a.shape, np.uint8)
        cv2.fillPoly(m, [np.array(poly, np.int32) + PAD], 255)
        a[m > 0] = 0
    return rgb, a

def clean_edges(rgb, a, parts, yy):
    """内側の確実な色を外へ延ばし、それと合わない縁の画素(元背景の残り)を消す"""
    core = cv2.erode((a > .97).astype(np.uint8), disk(8)).astype(np.float32)
    acc, wsum = np.zeros_like(rgb), np.zeros_like(a)
    for s, g in ((5, 1), (12, 1e-2), (30, 1e-5)):
        acc += g * blur(rgb * core[..., None], s)
        wsum += g * blur(core, s)
    extended = acc / np.maximum(wsum, 1e-9)[..., None]

    band = 1 - blur(core, 3)
    diff = to_lab(rgb) - to_lab(extended)
    dark = smooth(-diff[..., 0], 12, 30)                                   # 暗い縁
    blue = smooth(-diff[..., 2], 14, 34) * (yy < parts["blue_fringe_max_y"])  # 青い縁(髪)
    bad = np.clip(dark + blue, 0, 1) * smooth(band, .5, 1.)
    bad = blur(bad * np.where(yy > parts["soft_edge_min_y"], .8, 1), 1.)

    edge = smooth(blur(a, 1.5), .5, .97)
    choke = smooth(blur(cv2.erode(a, disk(2)), 1.5), .25, .95)
    alpha = np.minimum(edge, choke) * (1 - .95 * bad)

    hair = yy < parts["hair_max_y"] + PAD
    mix = smooth(1 - blur(core, 4), .45, 1)[..., None] * np.where(hair, .55, .9)[..., None]
    return rgb * (1 - mix) + extended * mix, alpha


# ---------- 2. 色合わせ（曇り・日陰向け） ----------
def match_tone(col, alpha, parts, yy, xx):
    lin = to_linear(col)
    logy = np.log(np.maximum(lin @ LUMA, 1e-4).astype(np.float32))
    small = cv2.resize(logy, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA)
    base = cv2.resize(cv2.bilateralFilter(small, -1, .5, 12), (logy.shape[1], logy.shape[0]))

    x0, y0, x1, y1 = parts["white_ref"]                  # 白い服の領域 = 色の基準
    ref = (yy > y0 + PAD) & (yy < y1 + PAD) & (xx > x0 + PAD) & (xx < x1 + PAD) & (alpha > .99)
    l0, l1 = parts["legs_y"]
    legs_ref = (yy > l0 + PAD) & (yy < l1 + PAD) & (alpha > .99)

    # 日差しの明暗を弱める。布は明るい側だけ、足は両側
    hi = np.maximum(base - np.median(base[ref]), 0)
    hl = base - np.median(base[legs_ref])
    ramp = smooth(yy, *parts["sun_ramp_y"])
    leg = smooth(yy, parts["legs_blend_y"][0] + PAD, parts["legs_blend_y"][1] + PAD)
    lin = lin * np.exp(-(.72 * hi * ramp * (1 - leg) + .62 * hl * leg))[..., None]
    sun = np.clip(smooth(hi, .1, .75) * (1 - leg) + smooth(hl, -.1, .5) * leg, 0, 1) * ramp

    # 白い服が中間色(わずかに青)になる係数。日なただった所には掛けない
    white = np.median(lin[ref], 0)
    gain = (white.mean() / white) ** .7 * np.array([1.035, 1.0, .975])
    lin = lin * np.exp(np.log(gain) * (1 - sun)[..., None])
    lin = lin * (1 + sun[..., None] * np.array([-.10, -.01, .03]))
    lin = lin * (.43 / np.median(lin[ref] @ LUMA)) ** .75

    lin = lin * (1.05 - .17 * smooth(yy / yy.shape[0], .35, 1.0))[..., None]   # 上からの光
    lin = lin / (1 + np.maximum(lin - .75, 0) * .6)                            # 白飛び抑え
    out = to_srgb(lin)
    gray = (out @ LUMA)[..., None]
    return gray + (out - gray) * .96


# ---------- 3. 配置 ----------
def placement(shape, scene, horizon_ratio, keystone=True):
    """カメラが水平に近い背景(地平線が画面中央寄り)ほど、見下ろしのゆがみを補正"""
    h0, w0 = shape
    k = float(np.clip((horizon_ratio - .33) / .147, 0, 1)) if keystone else 0.
    top, bottom = 1 - .05 * k, 1 + .08 * k
    sc, cx, fy = scene["scale"], scene["foot"][0], scene["foot"][1]
    hh, ww = (h0 - 2 * PAD) * sc, w0 * sc
    src = np.float32([[0, PAD], [w0, PAD], [w0, h0 - PAD], [0, h0 - PAD]])
    dst = np.float32([[cx - ww / 2 * top, fy - hh], [cx + ww / 2 * top, fy - hh],
                      [cx + ww / 2 * bottom, fy], [cx - ww / 2 * bottom, fy]])
    return cv2.getPerspectiveTransform(src, dst)

def warp(col, alpha, M, size):
    pre = blur(np.dstack([col * alpha[..., None], alpha]).astype(np.float32), .6)
    r = cv2.warpPerspective(pre, M, size, flags=cv2.INTER_LINEAR)
    return r[..., :3], r[..., 3]                         # 乗算済みの色, 不透明度


# ---------- 4. 背景ぼかし ----------
def defocus(bg, Y, scene, q):
    """地面は平面、地平線より上は無限遠とみなし、足元にピントを置く"""
    hz, fy = scene["horizon_y"], scene["foot"][1]
    radius = np.clip(1 - (Y - hz) / (fy - 60 * q - hz), 0, 1) * 8.5 * q
    if "near_grass_min_y" in scene:
        # 手前に立つ枯れ草を色で見分ける仮処置。製品では奥行き推定に置き換える
        b = cv2.cvtColor(bg, cv2.COLOR_BGR2LAB)[..., 2].astype(np.float32)
        g = smooth(blur(cv2.dilate(smooth(b, 133, 141).astype(np.float32), disk(4)), 3), .2, .8)
        y0 = scene["near_grass_min_y"]
        g = g * smooth(Y, y0, y0 * 76 / 68)
        radius = radius * (1 - g) + np.minimum(radius, 1.5) * g

    lin = (bg / 255.).astype(np.float32) ** 2.2
    radii, stack = [0, 1, 2, 4, 6, 8.5], [lin]
    for r in radii[1:]:
        n = int(np.ceil(r)) * 2 + 3
        gy, gx = np.mgrid[:n, :n] - n // 2
        ker = np.clip(r + .5 - np.hypot(gy, gx), 0, 1)
        stack.append(cv2.filter2D(lin, -1, (ker / ker.sum()).astype(np.float32)))
    out = np.zeros_like(lin)
    for i, r in enumerate(radii):
        lo = radii[i - 1] if i else -1
        hi = radii[i + 1] if i < len(radii) - 1 else 99
        w = np.where(radius <= r, np.clip((radius - lo) / (r - lo), 0, 1),
                     np.clip((hi - radius) / (hi - r), 0, 1))
        out += stack[i] * w[..., None]
    return out


# ---------- 5. 接地影 ----------
def ground_shadow(A, M, feet, X, Y, q):
    def pt(p):
        v = M @ np.array([p[0] + PAD, p[1] + PAD, 1.])
        return v[:2] / v[2]
    ip = lambda p: tuple(int(v) for v in p)
    H, W = A.shape
    sh = np.zeros_like(A)
    for f in feet["list"]:                               # 足裏の線(つま先-かかと)の影
        t, h = pt(f["toe"]), pt(f["heel"])
        for dens, grow, s in ((.95, 0, 7 * q), (.6, 16 * q, 22 * q), (.4, 50 * q, 60 * q)):
            u = np.zeros_like(A)
            cv2.line(u, ip(t), ip(h), 1., int(f["width"] * 1.6 * q + grow))
            sh = darken(sh, dens * (blur(u, s) if s < 12 else blur_wide(u, s)))

    # 足の輪郭に沿った接地影
    near = np.zeros(A.shape, bool)
    for f in feet["list"]:
        near |= np.abs(X - pt(f["center"])[0]) < f["reach"] * q
    ft = A * smooth(Y, pt((0, feet["contact_y"][0]))[1], pt((0, feet["contact_y"][1]))[1]) * near
    for dy, s, dens in ((5 * q, 5 * q, .9), (10 * q, 14 * q, .75), (16 * q, 34 * q, .6)):
        u = cv2.warpAffine(ft.astype(np.float32), np.float32([[1, 0, 3 * q], [0, 1, dy]]), (W, H))
        sh = darken(sh, dens * np.clip(blur(u, s) * 1.35, 0, 1))

    # スカート下の広く薄い影
    c = (pt(feet["list"][0]["toe"]) + pt(feet["list"][-1]["heel"])) / 2
    e = np.exp(-(((X - c[0] - 15 * q) / (430 * q)) ** 2 + ((Y - c[1] + 55 * q) / (135 * q)) ** 2))
    return .86 * darken(sh, .55 * e)


# ---------- 全体 ----------
def compose(cfg, doll, photos):
    bg = read_image(photos / cfg["background"], cv2.IMREAD_COLOR)
    if bg is None:
        raise SystemExit(f"背景を読めません: {cfg['background']}")
    BH, BW = bg.shape[:2]
    parts = doll["parts"]
    # 設定の座標は0-1の比率。ここで画素に直す
    scene = {"foot": (cfg["foot"][0] * BW, cfg["foot"][1] * BH),
             "horizon_y": cfg["horizon"] * BH}
    if "near_grass_min" in cfg:
        scene["near_grass_min_y"] = cfg["near_grass_min"] * BH

    rgb, a = load_cutout(photos / doll["cutout"], doll["erase"])
    scene["scale"] = cfg["height"] * BH / (a.shape[0] - 2 * PAD)
    q = scene["scale"] / REF_SCALE
    yy, xx = np.mgrid[0:a.shape[0], 0:a.shape[1]].astype(np.float32)
    Y, X = np.mgrid[0:BH, 0:BW].astype(np.float32)

    Mn = placement(a.shape, scene, cfg["horizon"], keystone=False)
    nc, na = warp(rgb, a, Mn, (BW, BH))
    naive = np.clip(nc + bg * (1 - na[..., None]), 0, 255).astype(np.uint8)

    col, alpha = clean_edges(rgb, a, parts, yy)
    col = match_tone(col, alpha, parts, yy, xx)
    M = placement(a.shape, scene, cfg["horizon"])
    C, A = warp(col, alpha, M, (BW, BH))

    back = defocus(bg, Y, scene, q)
    back = back * (1 - ground_shadow(A, M, doll["feet"], X, Y, q))[..., None]

    fg = np.where(A[..., None] > 1e-3, to_linear(C / np.maximum(A, 1e-3)[..., None]), 0)
    rim = np.clip(blur_wide(1 - A, 6 * q), 0, 1) * A * .09              # 背景光の回り込み
    fg = fg * (1 - rim[..., None]) + blur_wide(back.astype(np.float32), 28 * q) * rim[..., None]
    out = to_srgb(fg * A[..., None] + back * (1 - A[..., None]))
    noise = np.random.default_rng(1).normal(0, 1, A.shape).astype(np.float32)
    out += blur(noise, .7)[..., None] * 2.2 * A[..., None]              # 粒子を合わせる
    return np.clip(out, 0, 255).astype(np.uint8), naive


def save(path, img):
    ok, buf = cv2.imencode(Path(path).suffix or ".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 95])
    Path(path).write_bytes(buf.tobytes())


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("config")
    ap.add_argument("-o", "--out", default="out.jpg")
    ap.add_argument("--naive", help="比較用に、貼っただけの画像も保存")
    ap.add_argument("--photos", default=Path(__file__).resolve().parents[2] / "test-photos" / "blend", type=Path)
    args = ap.parse_args()
    scene_path = Path(args.config).resolve()
    cfg = json.loads(scene_path.read_text(encoding="utf-8"))
    doll = json.loads((scene_path.parent.parent / cfg["doll"]).read_text(encoding="utf-8"))
    result, naive = compose(cfg, doll, args.photos)
    save(args.out, result)
    if args.naive:
        save(args.naive, naive)
