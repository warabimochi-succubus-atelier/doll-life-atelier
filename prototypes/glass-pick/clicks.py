"""枠で囲んだあと、いちばん大きく間違っている所を1回ずつクリックして直したときの、正解との重なり。masks.py のあとに動かす。

  python clicks.py 写真と cases.json のフォルダ
"""
import json, os, sys
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
folder = sys.argv[1]
at = lambda n: os.path.join(folder, n)
cases, sizes = json.load(open(at("cases.json"), encoding="utf-8")), json.load(open(at("sizes.json")))
opt = ort.SessionOptions()
opt.intra_op_num_threads = 4
dec = ort.InferenceSession(os.path.join(HERE, "..", "ml-cutout", "models", "mobile-sam", "decoder.onnx"), opt, providers=["CPUExecutionProvider"])


def decode(f, pts, labels, w, h):
    feed = {"image_embeddings": f, "point_coords": np.array([pts], np.float32), "point_labels": np.array([labels], np.float32), "mask_input": np.zeros((1, 1, 256, 256), np.float32),
            "has_mask_input": np.zeros(1, np.float32), "orig_im_size": np.array([h, w], np.float32)}
    return dec.run(None, feed)[0][0, 0] > 0


def worst(err):
    """間違いのうち、いちばん内側（縁から遠い）の画素。1/4 に縮めて、四角で削って探す"""
    e = np.pad(err[::4, ::4], 1)
    last = e
    while e.any():
        last = e
        e = e & np.roll(e, 1, 0) & np.roll(e, -1, 0) & np.roll(e, 1, 1) & np.roll(e, -1, 1)
        depth_ = e
    y, x = np.argwhere(last)[0] - 1
    return x * 4 + 1, y * 4 + 1


iou = lambda a, b: (a & b).sum() / (a | b).sum()
print(f"{'':12s} 枠だけ → 1〜4 回クリック")
total = {}
for key, c in cases.items():
    w, h = sizes[c["photo"]]
    p = [((150 + x / 1.2) * w / 1200, (80 + y / 1.2) * h / 798) if c.get("crop") else (x / 660 * w, y / 880 * h) for x, y in c["poly"]]
    im = Image.new("L", (w, h))
    ImageDraw.Draw(im).polygon(p, fill=1)
    truth, f = np.asarray(im) > 0, np.load(at(c["photo"] + ".npy"))
    xs, ys = zip(*p)
    m = 5 if c.get("crop") else 15
    x0, y0, x1, y1 = max(0, min(xs) - m), max(0, min(ys) - m), min(w, max(xs) + m), min(h, max(ys) + m)
    auto = [[(x0 + x1) / 2, y0 + (y1 - y0) * v] for v in (.25, .75)]
    for way in ("置き換え", "自動も残す", "足し引き"):
        ins, outs, row, mask = [], [], [], None
        for n in range(5):
            use = ins if way == "置き換え" and ins else auto + ins
            new = decode(f, use + outs + [[x0, y0], [x1, y1]], [1] * len(use) + [0] * len(outs) + [2, 3], w, h)
            if way == "足し引き" and mask is not None:
                new = (mask | new) if added else (mask & new)
            mask = new
            row.append(iou(mask, truth))
            miss, over = truth & ~mask, mask & ~truth
            added = miss.sum() >= over.sum()
            (ins if added else outs).append([*map(float, worst(miss if added else over))])
        total.setdefault(way, []).append(row)
        print(f"{key:12s} {way:6s}", *[f"{v:.2f}" for v in row], flush=True)
for way, r in total.items():
    r = np.array(r)
    print(f"平均 {way}", np.round(r.mean(0), 3), "0.9 以上", (r >= .9).sum(0), "いちばん悪い", np.round(r.min(0), 2))
