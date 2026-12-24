"""1つのモデルだけを動かし、切り抜きのマスク・時間・使ったメモリの最大を出す（モデルごとに別のプロセスで動かす。Windows）。

使い方: python quantized.py モデル名 元の写真 [...] --out 出力フォルダ
  モデル名は compare-models.py の MODELS。書き出すもの：<名前>-<モデル>-mask.png
"""
import argparse
import ctypes
import importlib.util
import os
from ctypes import wintypes

from PIL import Image, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("compare_models", os.path.join(HERE, "compare-models.py"))
compare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compare)


class Memory(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [(n, ctypes.c_size_t) for n in (
        "peak_set", "set", "a", "b", "c", "d", "commit", "peak_commit")]


def peak():
    """このプロセスが確保したメモリの最大（MB）"""
    m = Memory(cb=ctypes.sizeof(Memory))
    k = ctypes.WinDLL("kernel32")
    k.GetCurrentProcess.restype = wintypes.HANDLE
    k.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
    k.K32GetProcessMemoryInfo(k.GetCurrentProcess(), ctypes.byref(m), m.cb)
    return m.peak_commit / 1e6


p = argparse.ArgumentParser()
p.add_argument("model")
p.add_argument("photos", nargs="+")
p.add_argument("--out", default=".")
a = p.parse_args()
photos = [(os.path.splitext(os.path.basename(f))[0], ImageOps.exif_transpose(Image.open(f)).convert("RGB")) for f in a.photos]
for _, photo in photos:
    photo.thumbnail((2048, 2048))
before = peak()
for name, photo in photos:
    mask, seconds = compare.run(a.model, photo)
    mask.save(os.path.join(a.out, f"{name}-{a.model}-mask.png"))
    print(f"{a.model} {name} {seconds:.1f}s  増えたメモリの最大 {peak() - before:.0f}MB", flush=True)
