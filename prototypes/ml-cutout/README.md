# 機械学習での切り抜きの検証

端末内の機械学習で、元のドール写真からドールを切り抜けるかを試す。写真アプリの被写体切り抜き（今の手順）や、グリーンバック（0.27.0）の代わりになるかを見る。本体のアプリには入れていない。

- モデル: BiRefNet_lite（ZhengPeng7。コードと重みは MIT）。ONNX は [onnx-community/BiRefNet_lite-ONNX](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX)（MIT）の `onnx/model.onnx`（32ビット、224MB）と `onnx/model_fp16.onnx`（16ビット、115MB）。学習に使ったデータ（DIS-TR）自体の利用条件は、本体に入れる前に確かめる
- モデルは `models/` に置く（`birefnet-lite.onnx`・`birefnet-lite-fp16.onnx`）。大きいのでコミットしない（.gitignore 済み）
- 写真はどこにも送らない

## PC で品質を見る（cutout.py）

Python 3.13 と numpy・onnxruntime・Pillow が要る（onnxruntime は Python 3.15 用がまだない）。

```
py -3.13 -m venv .venv
.venv\Scripts\python -m pip install numpy onnxruntime pillow
.venv\Scripts\python cutout.py 元の写真.jpg 写真アプリの切り抜き.png --out 出力フォルダ
```

## ブラウザで試す（index.html）

```
npm install        # onnxruntime-web 1.31.1（node_modules/ はコミットしない）
python tools/dev-server.py   # リポジトリの直下で起こす
```

http://localhost:8766/prototypes/ml-cutout/ を開き、元のドール写真を選ぶ。

## 結果（2026年12月16日）

### ブラウザでは動かない

PC の Chromium（アプリ内のブラウザ、Intel の内蔵 GPU）で、32ビット・16ビットとも、WebGPU・WebAssembly とも推論の途中でメモリが足りなくなる（std::bad_alloc）。

- モデルの中の変形畳み込み（`aspp_deforms`）が、GPU で動かせない形で書き出されていて、CPU（WebAssembly）で計算される。その途中の計算が、WebAssembly の 4GB に入りきらない
- 入力は 1024×1024 で決まっていて、小さくできない
- iPhone の Safari も同じ仕組みなので、この ONNX のままでは動かない見込み。ブラウザで使うなら、変形畳み込みのないモデルか、書き出し方を変えたものが要る

### PC の Python では動く。品質はよい

部屋で撮ったドール写真（1500×2000 に縮小した JPEG。布なし）で、写真アプリの切り抜きと比べた。推論は PC の CPU で約11秒（16ビット・32ビットで結果は同じ）。

- 後ろのクッションを、写真アプリは一緒に残したが、BiRefNet_lite はドールだけを切り抜いた
- 頭の上・肩の髪の縁、肩にかかる細い毛、服のフリルは、写真アプリと同じくらいきれい
- クッションに重なっていた細い毛は落ちる（写真アプリは、クッションごと残している）

## 検討：PC と iPhone（PWA）の役割分担

品質はよいが、iPhone のブラウザでは今は動かない。将来 iPhone で動くモデルが出るまでのあいだ、次の分担も考えられる（まだ決めていない）。

- PC で切り抜く（このスクリプトのような、PC の中だけで動く道具）。できた PNG を、AirDrop やファイルAppで iPhone に渡し、今の「切り抜きを読み込む」で使う
- 写真は PC と iPhone の中だけで扱い、サーバーには送らない（今の方針のまま）
- 照合には、これまでどおり元のドール写真の撮影情報を使う
