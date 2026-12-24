"""BEN2（公式の重み）を、入力の大きさを決めて ONNX（16ビット）に書き出す。

使い方: models/ben2-venv/Scripts/python.exe ben2-export.py 512   → models/ben2-512-fp16.onnx
BEN2.py はモデルの定義（class Mlp〜BEN_Base の計算）だけを使い、画像や動画の処理は読み込まない
"""
import math
import os
import re
import sys

import numpy as np
import onnx
import torch
import torch.nn as nn
import torch.nn.functional as F
import torch.utils.checkpoint as checkpoint
from einops import rearrange
from onnxconverter_common import float16
from safetensors.torch import load_file

HERE = os.path.dirname(os.path.abspath(__file__))
SRC, OUT = os.path.join(HERE, "models", "ben2-src"), os.path.join(HERE, "models")
size = int(sys.argv[1])
assert size % 64 == 0

text = open(os.path.join(SRC, "BEN2.py"), encoding="utf-8").read()
text = text[text.index("class Mlp(") : text.index("def loadcheckpoints(")].rstrip()
text = re.sub(r"^\s*@torch\.(inference_mode|autocast)\(.*\)\s*$", "", text, flags=re.M)  # 書き出しの邪魔になる
text = re.sub(r"round\((h|w) / pool_ratio\)", r"round(int(\1) / pool_ratio)", text)  # 大きさは決まっているので、ただの整数にする
scope = dict(torch=torch, nn=nn, F=F, np=np, math=math, rearrange=rearrange, checkpoint=checkpoint, DropPath=lambda p: nn.Identity(),
             to_2tuple=lambda v: v if isinstance(v, tuple) else (v, v), trunc_normal_=nn.init.trunc_normal_)
exec(compile(text, "BEN2.py", "exec"), scope)

model = scope["BEN_Base"]()
missing, extra = model.load_state_dict(load_file(os.path.join(SRC, "model.safetensors")), strict=False)
print("足りない重み", [m for m in missing if "relative_position_index" not in m], "余った重み", extra)
model.eval()
for m in model.modules():
    if hasattr(m, "inplace"):
        m.inplace = False
path = os.path.join(OUT, f"ben2-{size}.onnx")
with torch.no_grad():
    x = torch.randn(1, 3, size, size)
    want = model(x).numpy()
    torch.onnx.export(model, (x,), path, input_names=["pixel_values"], output_names=["alphas"], opset_version=18, dynamo=True, external_data=False)
half = float16.convert_float_to_float16(onnx.load(path), keep_io_types=True)
onnx.save(half, path.replace(".onnx", "-fp16.onnx"))
np.savez(os.path.join(OUT, f"ben2-{size}-check.npz"), x=x.numpy(), y=want)
print(size, "書き出した", os.path.getsize(path), os.path.getsize(path.replace(".onnx", "-fp16.onnx")))
