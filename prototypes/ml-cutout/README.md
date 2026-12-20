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

## ほかのモデルと比べる（2026年12月18日）

BiRefNet_lite がブラウザで動かないので、ブラウザで動きそうな形のモデルを探した。どれもライセンスは Apache-2.0 か MIT。`models/` に置き、版を固定したアドレスから取った。

| 名前（`models/` のファイル） | 取ったところ | ライセンス | 大きさ |
|---|---|---|---|
| anime-seg（`anime-seg.onnx`） | [skytnt/anime-seg](https://huggingface.co/skytnt/anime-seg) の `isnetis.onnx`（版 493cb60） | Apache-2.0 | 176MB |
| ormbg（`ormbg.onnx`） | [schirrmacher/ormbg](https://huggingface.co/schirrmacher/ormbg) の `ormbg.onnx`（版 6253b31） | Apache-2.0 | 176MB |
| MODNet（`modnet-fp16.onnx`） | [Xenova/modnet](https://huggingface.co/Xenova/modnet) の `onnx/model_fp16.onnx`（版 fa2fa54） | Apache-2.0 | 13MB |
| BEN2（`ben2-fp16.onnx`） | [onnx-community/BEN2-ONNX](https://huggingface.co/onnx-community/BEN2-ONNX) の `onnx/model_fp16.onnx`（版 c552aa8） | MIT | 219MB |

RMBG-1.4 は非商用だけ、onnx-community/ISNet-ONNX は AGPL-3.0 なので外した。

### PC で品質を見る（compare-models.py）

```
.venv\Scripts\python compare-models.py 元の写真.jpg --out 出力フォルダ
```

部屋で撮ったドール写真（1500×2000。後ろにクッションとテレビ）で比べた。PC の CPU での推論の時間と結果：

| モデル | 推論 | 結果 |
|---|---|---|
| BiRefNet_lite | 11s | きれい（前と同じ） |
| BEN2 | 14s | BiRefNet_lite と同じくらいきれい。髪の縁も自然 |
| ormbg | 1.7s | ドールはよいが、後ろのクッション・テレビ・床の一部まで残る |
| MODNet | 0.4s | ドールはおおむね取れるが、髪の周りに背景がうっすら残り（にじみ）、クッションの一部も残る |
| anime-seg | 1.8s | ドール全体が半透明になる（写真のドールを、アニメの人物とみなさない） |

### ブラウザで動くか（index.html）

検証ページでモデルを選べるようにした（入力の大きさ・正規化・出力の扱いは、選択肢の `data-*` に書いた）。PC のアプリ内のブラウザ（Chromium、Intel の内蔵 GPU、WebGPU）で：

- **MODNet：動く**。準備 1.9s、推論は初回 8.3s（GPU のプログラムを作る時間を含む）、2回目 0.2s
- **BEN2：動く**。モデルの読み込み 0.5s、準備 1.5s、推論は初回 16.3s。結果は PC の CPU と同じ（半透明の画素 3.7%）。2回目は、画面が隠れていたためか終わらず、測れなかった
- **ormbg：動かない**。WebGPU の MaxPool が ceil_mode に対応していない（WebAssembly なら動くはず）

### iPhone の Safari で動くか（2026年12月18日）

iPhone（iOS 18.7、Safari 27.2、WebGPU あり、crossOriginIsolated でないためスレッド 1）で、PC の `tools/dev-server.py --https` から検証ページを開いた。

- **BEN2：動かない**。写真を読み込んでしばらくすると、ページがリロードされる（Safari がメモリ不足でタブを閉じたしるし）。2400万画素（4284×5712）の写真でも、小さい写真でも同じなので、写真の大きさではなく BEN2 そのものが収まらない
- **MODNet：動くが質が足りない**。2400万画素の写真で、モデルの読み込み 2.6s、準備 6.2s、推論 1143ms（前処理 44ms・後処理 94ms）。ただ、ドールの後ろの窓・壁・クッションが大きく残り、髪の一部が欠けた。PC で見た結果（にじみ程度）より悪い

### まとめ（今の時点）

iPhone のブラウザで動いて、しかもドールをきれいに切り抜けるモデルは、今のところない。アプリはこれまでどおり写真アプリの切り抜きを使い、機械学習の切り抜きは入れない。上の「PC と iPhone の役割分担」は、まだ決めていない。

### 次に確かめること

- iPhone で動く大きさ（数十MB まで）で、BEN2・BiRefNet_lite に近い質のモデルが出たら試す
- 写真を増やす（全身・別の服・黒髪・屋外。写真アプリの切り抜きとも並べる）

## BEN2 と BiRefNet_lite を写真を増やして比べる（2026年12月19日）

iPhone の標準のカメラで撮ったドール写真 13 枚（受け取りサーバーで PC へ送ったもの。長辺 2048px に縮めて切り抜く）で、BEN2（16ビット）と BiRefNet_lite（16ビット）を PC の CPU で比べた。2枚は写真アプリの切り抜きとも並べた（`compare-models.py --pair`）。写真の内訳：全身（スタンドあり）4枚、アップ・バストアップ 6枚、座った姿 3枚。金髪・銀髪・茶髪・黒髪、白い服・柄の着物、2体並び、暗い部屋。屋外の写真はない。

- 推論の時間：どちらも1枚 9〜25 秒で、差ははっきりしない
- ドールの切り抜きの質は、ほとんどの写真で同じくらい。どちらもドールスタンドは残す（「切り抜きを消す」で消す）
- BEN2 が負けた所：ドールのすぐ横にある、白い毛足の敷物（1枚）とクッション（1枚）を、ドールの一部として残す
- BiRefNet_lite が負けた所：ドールの下の毛布の柄（葉の模様）を残す（1枚）。背景から浮いた細い毛の縁に、暗い背景の色が付く（1枚）
- 写真アプリの切り抜き：周りに床の色がにじんだ縁が残り、スタンドの台を落として支柱だけ残すことがある。どちらのモデルも、縁はこれよりきれい

まとめ：どちらが優れているとは言えない。失敗の出方が違い（BEN2 はドールの近くの柔らかい物を残す、BiRefNet_lite は柄や暗い背景の縁）、写真によって良いほうが変わる。仕様書の案どおり、切り替えられる作りにする意味がある。Web のアプリで初めに選ぶのは、ブラウザで動く BEN2 にする。
