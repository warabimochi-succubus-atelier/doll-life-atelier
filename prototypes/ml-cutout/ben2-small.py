"""ben2-export.py で作った 512 版の重みを小さくする（行列の重みは 4 ビット、ほかは 16 ビット）。

使い方: models/ben2-venv/Scripts/python.exe ben2-small.py 512   → models/ben2-512-int4.onnx
onnxruntime は .venv に入れたものを借りる
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(os.path.join(HERE, ".venv", "Lib", "site-packages"))
import onnx
from onnxconverter_common import float16
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer

size = int(sys.argv[1])
path = os.path.join(HERE, "models", f"ben2-{size}")
q = MatMulNBitsQuantizer(onnx.load(path + ".onnx"), block_size=32, is_symmetric=True, accuracy_level=0)
q.process()
model = float16.convert_float_to_float16(q.model.model, keep_io_types=True, disable_shape_infer=True)
onnx.save(model, path + "-int4.onnx")
ops = [n.op_type for n in model.graph.node]
print("4ビットにした行列", ops.count("MatMulNBits"), "残った行列（重みの無い掛け算を含む）", ops.count("MatMul") + ops.count("Gemm"), "大きさ", os.path.getsize(path + "-int4.onnx"))
big = sorted(((len(t.raw_data), t.name, list(t.dims)) for t in model.graph.initializer), reverse=True)[:6]
print(*big, sep="\n")
