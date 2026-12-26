"""窓の写真を長辺 1024 に縮め、MobileSAM の選択（クリック・枠）を書き出す（compare.js が読む）。

  python masks.py 写真と cases.json のフォルダ   （../ml-cutout の Python とモデルを使う。特徴は .npy に残し、次から使い回す）
"""
import importlib.util, json, os, sys, time
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("mobile_sam", os.path.join(HERE, "..", "ml-cutout", "mobile-sam.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

folder = sys.argv[1]
at = lambda n: os.path.join(folder, n)
cases = json.load(open(at("cases.json"), encoding="utf-8"))
sam, sizes = m.Sam(), {}


def decode(points, labels, w, h, name):
    feed = {"image_embeddings": sam.features, "point_coords": np.array([points], np.float32), "point_labels": np.array([labels], np.float32),
            "mask_input": np.zeros((1, 1, 256, 256), np.float32), "has_mask_input": np.zeros(1, np.float32), "orig_im_size": np.array([h, w], np.float32)}
    masks = sam.decoder.run(None, feed)[0]
    (masks[0] > 0).astype(np.uint8).tofile(at(name))


for name in sorted({c["photo"] for c in cases.values()}):
    im = Image.open(at(name + ".jpg")).convert("RGB")
    k = 1024 / max(im.size)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    w, h = sizes[name] = im.size
    if not os.path.exists(at(name + ".npy")):
        open(at(name + ".rgba"), "wb").write(im.convert("RGBA").tobytes())
        sam.embed(im)
        np.save(at(name + ".npy"), sam.features)
    sam.features = np.load(at(name + ".npy"))
    for key, c in cases.items():
        if c["photo"] != name:
            continue
        clicks = [[u * w, v * h] for u, v in c["clicks"]]
        for n in range(1, len(clicks) + 1):
            decode(clicks[:n] + [[0, 0]], [1] * n + [-1], w, h, f"{key}.sam{n}")
        # 枠：正解を囲む四角。ぴったり・外へ 2%・内へ 2%・角ごとにばらばらに 3%（写真の長辺に対して）
        p = np.array([[(150 + x / 1.2) * w / 1200, (80 + y / 1.2) * h / 798] if c.get("crop") else [x / 660 * w, y / 880 * h] for x, y in c["poly"]])
        x0, y0, x1, y1 = *p.min(0), *p.max(0)
        for tag, d in (("ぴったり", (0, 0, 0, 0)), ("外2", (-20, -20, 20, 20)), ("内2", (20, 20, -20, -20)), ("ずれ3", (30, -30, 30, -30))):
            if c.get("crop"):
                d = [v / 4 for v in d]  # 小さい窓なので、ずれも小さく
            b = np.clip([x0 + d[0], y0 + d[1], x1 + d[2], y1 + d[3]], 0, [w, h, w, h])
            decode([b[:2], b[2:]], [2, 3], w, h, f"{key}.box{tag}")
            for auto, us in (("自動2", ((.5, .25), (.5, .75))), ("自動3", ((.5, .2), (.5, .5), (.5, .8)))):
                decode([[b[0] + (b[2] - b[0]) * u, b[1] + (b[3] - b[1]) * v] for u, v in us] + [b[:2], b[2:]], [1] * len(us) + [2, 3], w, h, f"{key}.{auto}{tag}")
            if len(clicks) > 1:
                decode([*clicks[:2], b[:2], b[2:]], [1, 1, 2, 3], w, h, f"{key}.both{tag}")
json.dump(sizes, open(at("sizes.json"), "w"))
