# DirectML の試作（「PC への移行」の 10-3）

PC のアプリの外側（Electron）で、切り抜きのモデル（BEN2・BiRefNet_lite）を onnxruntime-node で動かせるかを確かめた試作。
DirectML（Windows の GPU）と CPU で、速さ・結果・メモリ・続けて動かせるかを比べた。本体とは別で、アプリには入れない。

## 準備

```
cd prototypes/dml-check
npm ci                      # onnxruntime-node 1.31.1（約 300MB。Windows x64 の分は 66MB。node_modules/ はコミットしない）
```

- Electron は `electron/node_modules/` のものを使う（先に `electron/` で `npm ci`）
- モデルは `prototypes/ml-cutout/models/` に置いたもの（`ben2-fp16.onnx`・`birefnet-lite-fp16.onnx`・`birefnet-lite.onnx`。取り方は `prototypes/ml-cutout/README.md`）
- onnxruntime-node のインストールのスクリプトは、Linux の CUDA 向けのファイルを取るためのもの。Windows では動かさなくてよい（DirectML の DLL は npm のパッケージに入っている）

## 使い方

PowerShell で（Git Bash から Electron を起動すると、引数によっては起動しないことがあった）:

```
..\..\electron\node_modules\electron\dist\electron.exe run.js --photos 写真のフォルダ --out 出力フォルダ [--ref 前の切り抜きのフォルダ] [--only ben2.dml,ben2.cpu] [--opt basic] [--arena off] [--limit 2] [--repeat 10]
```

| 引数 | 内容 |
|---|---|
| `--photos` | JPEG の写真のフォルダ（実写は `test-photos/` に置き、リポジトリに入れない） |
| `--out` | 切り抜き（元の大きさの PNG）と記録（`progress.txt`・`log.txt`）を置くフォルダ |
| `--ref` | 前に作った切り抜き（`<写真の名前>-<モデル>.png`。`prototypes/ml-cutout/compare-models.py` の出力）。不透明さを比べる |
| `--only` | 動かすもの（`モデル.動かし方`。モデルは `ben2`・`birefnet-lite`・`birefnet-lite32`、動かし方は `dml`・`cpu`）。「:」で区切ると Electron が URL とみなして起動しない |
| `--opt` | onnxruntime のグラフの最適化（`disabled`・`basic`・`extended`・`all`。既定は `all`） |
| `--arena off` | CPU でメモリをまとめて確保しない |
| `--limit` | 写真の枚数を減らす |
| `--repeat` | 1枚目の写真で続けて動かす回数（DirectML のとき） |

- 入力と出力の扱いは `js/cutout.js`（Web のアプリと同じ計算）。1024×1024 に縮めてモデルに入れる
- Electron の `nativeImage` は写真の向き（撮影情報の Orientation）を反映しないので、`js/exif.js` で向きを読んで回してからモデルに入れる

## 結果（2026年12月20日）

PC：Intel Core i7-1165G7、メモリ 16GB、GPU は Intel Iris Xe（内蔵。ドライバー 27.20.100.8853。あとで 30.0.100.9836 でも試した）。onnxruntime-node 1.31.1、Electron 45.8.2。写真は 13 枚（2400万画素と1200万画素のドール写真。前に `prototypes/ml-cutout/` で比べたもの）。

| モデル | 動かし方 | 推論（1枚） | 結果 | メモリ（Electron 全体） |
|---|---|---|---|---|
| BEN2（16ビット） | DirectML、最適化 `all`（既定） | 1枚目 8.2 秒、2枚目から 7.8 秒 | **崩れる**（背景が広く残り、ドールが欠ける。前の切り抜きとの差は平均 80〜137） | 約 5.7GB |
| BEN2 | DirectML、最適化 `basic` | 1枚目 8.3 秒、2枚目から 8.3 秒（13 枚） | 正しい（前の切り抜きとの差は平均 0.10〜0.69） | 約 5.7GB |
| BEN2 | CPU | 11.5〜14.7 秒 | 正しい（差 0.10〜0.21） | 約 3〜4GB |
| BEN2 | CPU、`--arena off` | 13.9〜18.8 秒 | 正しい | 約 0.9〜1.2GB |
| BiRefNet_lite（16ビット） | DirectML（最適化 `all`・`basic`・`disabled`） | — | **動かない**：GPU が止まる（`887A0020` DXGI_ERROR_DEVICE_HUNG、そのあと `887A0005` デバイスが外れた）。最適化なしでも融合したノードで失敗 | — |
| BiRefNet_lite（32ビット） | DirectML、最適化 `basic` | — | **動かない**（`80004005`） | — |
| BiRefNet_lite（16ビット） | CPU | 10.7〜11.2 秒 | 正しい | 約 8GB |
| BiRefNet_lite（16ビット） | CPU、`--arena off` | 14.4〜15.9 秒 | 正しい（差 0.06〜0.36） | 約 1.2〜1.8GB |

- 比べる相手：ブラウザ（WebGPU）で BEN2 が 1回目 13.3 秒・2回目 7.4 秒、ブラウザの WebAssembly で 81 秒（`js/cutout-model.js` の 8-1）
- BEN2 の DirectML は、最適化 `basic` で 13 枚と、続けて 10 回動かしても止まらなかった（`all` でも止まらないが、結果が崩れる）。`disabled` でも正しく、速さは同じくらい
- 準備（モデルを読んでセッションを作る）は、BEN2 で 1〜16 秒（初めは長い。GPU のプログラムを作るため）、BiRefNet_lite の DirectML で 14〜56 秒
- 後処理（不透明さを元の大きさに広げて PNG にする。`nativeImage`）は 1〜4 秒。アプリでは今までどおりページが行う
- DirectML のメモリ（約 5.7GB）は、内蔵 GPU が PC のメモリを使う分を含む

## 分かったこと（10-4 の進め方の案）

- BEN2 は、外側の DirectML で、グラフの最適化を `basic` にすれば正しく切り抜ける。速さはブラウザの WebGPU と同じくらい。既定の最適化では結果が崩れるので、必ず `basic` にする
- BiRefNet_lite は、この PC の GPU（Intel Iris Xe、古いドライバー）では DirectML で動かない。CPU なら 11〜16 秒で動く（ブラウザの WebAssembly の 81 秒より速い）。BiRefNet は CPU で動かすのがよい
- CPU でもメモリをまとめて確保しない（`enableCpuMemArena: false`）ようにすると、メモリは 2GB 以下に収まる。少し遅くなる（1〜4 秒）
- DirectML でも GPU は止まりうる（BiRefNet_lite で起きた）。止まったセッションはもう使えないので、外側では、止まったら CPU に切り替えて切り抜き直す
- 写真の読み込みと縮小・向きの扱いは、今までどおりページ（ブラウザ）で行い、外側には 1024×1024 の画素だけを渡すのがよい（`nativeImage` は写真の向きを反映せず、HEIC も読めない）
- ドライバーを 30.0.100.9836（2021年）に更新して試し直しても、BiRefNet_lite の DirectML は同じように GPU が止まった（最適化 `all`・`basic`）。BEN2 は既定の最適化では崩れ、`basic` では正しい（13 枚と続けて 10 回）のも同じ。もっと新しいドライバーや別の GPU では動く見込みはある
- 試し直したときは PC 全体が遅くなっていて（BEN2 の CPU が前の 11.5〜14.7 秒から 22 秒）、DirectML の BEN2 も 10〜14 秒だった。熱や電源の状態による違いとみて、速さは前の値で比べる
