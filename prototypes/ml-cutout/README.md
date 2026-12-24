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

## MobileSAM（2026年12月24日）

iPhone だけで切り抜けるかを見るため、指定した物だけを選ぶ小さなモデルを PC の CPU で試した（`mobile-sam.py`）。iPhone ではまだ試していない。

| ファイル（`models/mobile-sam/` に置く） | 取ってくる所 | 大きさ | SHA-256 |
|---|---|---|---|
| `encoder.onnx`（16ビット） | [moonbox-dev/MobileSAM-ONNX](https://huggingface.co/moonbox-dev/MobileSAM-ONNX) の `fp16/`（版 b9c04f7） | 14.1MB | 69e5ab89f4aa8b10350e147dc33f3b280b6dcac1c9791cf315b818ecf2c984a3 |
| `decoder.onnx`（32ビット） | 同じ | 16.5MB | 6d0602745ee8f93e8c57d9f660d824fbfec1cfd600b9ee8a060638e076feb266 |

元の [MobileSAM](https://github.com/ChaoningZhang/MobileSAM) は Apache-2.0。ONNX は第三者が変換したもの。

- 室内のドール写真 5 枚（長辺 2048px）。枠は、BEN2 の切り抜きを囲む四角を 3% 広げたもの（人が囲む代わり）
- 速さ：特徴を取るのに約 1 秒、マスクは 0.1 秒。縁の決め直しは numpy で 5〜8 秒（速くする工夫はしていない）
- BEN2 のマスクとの重なり（1 で同じ。正解との比較ではない）：

| 写真 | タップ1回 | 枠 | 枠＋縁の決め直し |
|---|---|---|---|
| 金髪・全身（丸い台） | 0.911 | 0.913 | 0.909 |
| 銀髪・アップ（暗い背景） | 0.972 | 0.963 | 0.964 |
| 白い髪・全身（散らかった部屋） | 0.983 | 0.986 | 0.982 |
| 銀髪・アップ（明るい壁） | 0.969 | 0.972 | 0.970 |
| 黒髪・赤い着物 | 0.001（服の一部だけを選んだ） | 0.965 | 0.963 |

- 枠で囲めば、5 枚ともドールの形はおおむね取れた。金髪の写真で重なりが低いのは、BEN2 が残す丸い台を MobileSAM が外したため（支柱の一部は残る）
- タップ1回は外れることがある
- 縁：マスクが 256×256 なので髪の縁はぼやけ、暗い背景の細い毛には背景の色が残る。金髪では、縁の決め直しで背景の黒が減り、毛先が出た。BEN2 には届かない
- 失敗：前後にぼけた髪のまわりに背景の茶色い塊が残る（銀髪・暗い背景）、敷物が残る（着物）、服の後ろのリボンが欠ける（明るい壁）

### ほかのモデルとの比較と、MODNet との組み合わせ（同じ日、PC だけ）

同じ 5 枚を BiRefNet_lite・BEN2・MODNet・ormbg でも切り抜いた（`compare-models.py`）。

- BiRefNet_lite と BEN2 は同じくらいきれい。ormbg は背景が残り、着物の写真では顔と髪が消えた。MODNet は 5 枚ともおおむね取れた
- RMBG-1.4 は下の「量子化版」で試した。試していないもの：RMBG-2.0（非商用だけ。いちばん小さい版でも 234MB で、公式のファイルはログインと同意が要る）、FastSAM（リポジトリは Apache-2.0 と書くが、元の YOLOv8 のコードは AGPL-3.0。公式の重みは ONNX でなく、変換が要る）

MODNet と MobileSAM の組み合わせ（`sam-modnet.py`）：場所は MobileSAM、縁は MODNet で決める。ドール写真 16 枚（1 枚は 2 人）を、BiRefNet_lite（1 枚だけ BEN2）の切り抜きをお手本として比べた。枠はお手本から作った。お手本は正解ではなく、丸い台を残すかどうかでも値が変わる。

| 1人の写真 15 枚 | MODNet | MODNet（枠の中だけを渡す） | MobileSAM | 組み合わせ |
|---|---|---|---|---|
| 重なりが 0.95 以上 | 10 枚 | 8 枚 | 12 枚 | 13 枚 |
| いちばん低い値 | 0.584 | 0.889 | 0.866 | 0.881 |

- MODNet の失敗は、ドールから離れた布団・袋・敷物が残る形が多い。組み合わせると消える
- 髪の縁は MobileSAM だけより良い。ただし暗い背景の広がった髪では、MobileSAM が内側とした所に背景の茶色が残り、MODNet だけのほうがきれい
- 2 人の写真（014）を 1 つの枠で囲むと、MobileSAM は背景のほうを選んだ（0.000）。1 人ずつ囲む形は試していない
- 2 つのモデルで約 44MB。iPhone での組み合わせは未確認。MODNet は前に iPhone で動いたが、質は PC より悪かった（原因は未確認）

### BEN2 と RMBG-1.4 の量子化版（同じ日、PC だけ）

| ファイル（`models/`） | 取ってくる所（Hugging Face） | ライセンス | 大きさ | SHA-256 |
|---|---|---|---|---|
| `ben2-int8.onnx` | moonbox-dev/BEN2-ONNX（版 c924414）`int8/model.onnx` | MIT | 131MB | dc60def496e0625875a3241cc2859aa189bc2143ff9f2c65fd5ec424e82f05f2 |
| `ben2-int4.onnx` | 同じ `int4/model.onnx` | MIT | 93MB | b98f199bde18bceea563fca7a18ed06601a3f81dfc4900f6bbe4584faf27ee4b |
| `rmbg14-fp16.onnx` | briaai/RMBG-1.4（版 da1d078）`onnx/model_fp16.onnx` | 非商用だけ | 88MB | 9fdfdb41866d872e0acf4a010c35c1a8547bf0eebe0d1544406bbf1c824cb59d |
| `rmbg14-q8.onnx` | 同じ `onnx/model_quantized.onnx` | 非商用だけ | 44MB | a6648479275dfd0ede0f3a8abc20aa5c437b394681b05e5af6d268250aaf40f3 |

ドール写真 16 枚（1 枚は 2 人）。速さとメモリは、1 枚をモデルごとに別のプロセスで順に動かして測った（`quantized.py`。CPU。写真 2 枚で測り、メモリはほぼ同じ値）。

| モデル | 時間 | 増えたメモリの最大 | 重なり（平均／最低） |
|---|---|---|---|
| BEN2 16ビット | 13〜15s | 2.6GB | お手本 |
| BEN2 8ビット | 14〜16s | 3.6GB | 1.000／0.999（BEN2 16ビットと） |
| BEN2 4ビット | 15〜17s | 3.5GB | 0.998／0.991（同じ） |
| RMBG-1.4 16ビット | 2s | 0.7GB | 0.858／0.365（BiRefNet_lite と。1 枚だけ BEN2） |
| RMBG-1.4 量子化 | 2s | 1.1GB | 0.854／0.360（同じ） |
| MODNet 16ビット | 0.4s | 0.25GB | 0.943／0.584（同じ） |

- BEN2 は 4ビットでも、見た目の差がほとんどない。入力の正規化は今の BEN2 と同じ（配布元の説明の 0〜1 のままだと、重なりが 0.995 に下がる）
- 量子化で小さくなるのはファイルだけ。使うメモリは減らず、CPU では増えた。配布元の GPU の測定でも 16ビット 4.4GB、4ビット 4.2GB。iPhone のメモリ不足は、量子化では解けない見込み（実機では未確認）
- RMBG-1.4 は量子化しても質が変わらないが、布団・かご・後ろの黒い機械を残し、着物の写真では前掛けが欠けた。MODNet より悪い

### IS-Net と U2-NetP、枠なしの組み合わせ（同じ日、PC だけ）

| ファイル（`models/`） | 取ってくる所（Hugging Face） | ライセンス | 大きさ | SHA-256 |
|---|---|---|---|---|
| `isnet.onnx`（一般用、32ビット） | BritishWerewolf/IS-Net（版 9783722）`onnx/model.onnx` | Apache-2.0 | 179MB | 60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a |
| `u2netp.onnx`（32ビット） | BritishWerewolf/U-2-Netp（版 7112208）`onnx/model.onnx` | Apache-2.0 | 4.6MB | 309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8 |

同じ 16 枚（1 枚は 2 人）、同じお手本で比べた。組み合わせは `auto-modnet.py`：U2-NetP がドールとした所とその近く（長辺の約 2.4%）だけ、MODNet の切り抜きを残す。人が枠を描く必要はない。

| | 大きさ | 重なりの平均 | 最低 | 0.95 以上 |
|---|---|---|---|---|
| anime-seg | 176MB | 0.779 | 0.000 | 9 枚 |
| IS-Net 一般用 | 179MB | 0.904 | 0.353 | 9 枚 |
| U2-NetP | 4.6MB | 0.923 | 0.52 | 9 枚 |
| MODNet | 13MB | 0.943 | 0.584 | 11 枚 |
| **U2-NetP＋MODNet** | 18MB | **0.968** | **0.890** | 13 枚 |
| U2-NetP の枠→MobileSAM＋MODNet | 49MB | 0.880 | 0.021 | 12 枚 |

- 時間とメモリの増え方（1 枚、CPU、別のプロセス）：IS-Net 1.4s・1.2GB、U2-NetP 0.2s・0.5GB、MODNet 0.4s・0.25GB
- U2-NetP＋MODNet：離れた布団・袋が消え、2 人の写真も切り抜けた。片方だけが残した物は消えるので、失敗を打ち消し合う。髪の縁は MODNet と同じ
- 残る弱点：ドールのすぐそばの物や床の影が少し残ることがある。U2-NetP が見落とした所は欠ける。最低の 0.890 は、丸い台を残すかどうかの違いが大きい
- U2-NetP だけ：場所は取れるが、縁がぼやける。テレビに映った人も残した（写真 2）
- 枠をなくして MobileSAM につなぐ形は、2 人の写真とテレビの写真で大きく失敗した
- 組み合わせの広さ（約 2.4%）は、この 16 枚を見る前に決めた値で、調整はしていない。屋外の写真、枠の外の人が映る写真は少ないか、ない

### ほかの候補の調査と、BiRefNet_lite の 512 版・MODNet の 32ビット版（同じ日、PC だけ）

| ファイル（`models/`） | 取ってくる所（Hugging Face） | ライセンス | 大きさ | SHA-256 |
|---|---|---|---|---|
| `birefnet-lite-512-fp16.onnx` | studioludens/birefnet-lite-512（版 962e679）`onnx/model_fp16.onnx` | MIT | 98MB | eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516 |
| `modnet.onnx`（32ビット） | Xenova/modnet（版 fa2fa54）`onnx/model.onnx` | Apache-2.0 | 26MB | 07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9 |

**MODNet が iPhone で悪かった原因の候補**：[litert-community/MODNet-LiteRT](https://huggingface.co/litert-community/MODNet-LiteRT) の説明に、Android の GPU（Mali）で 16ビットのまま計算すると、InstanceNorm の途中の値があふれて縁のにじみやまだらが出る、とある。前に iPhone で使ったのも 16ビット版と WebGPU だった。iPhone で同じことが起きるかは未確認。PC の CPU では 16ビット版と 32ビット版の差はほとんどない（不透明さの差の平均 0.0004 以下）ので、iPhone で 32ビット版か WebAssembly と比べれば分かる。

512 版を同じ 16 枚で比べた（`crop-512.py`）。「範囲だけ」は、U2-NetP がドールとした所を囲む四角（8% 広げる）だけを 512 版に渡す形。

| | BiRefNet_lite 1024 との重なり（平均／最低／0.95 以上） | BEN2 との重なり（同じ） |
|---|---|---|
| U2-NetP＋MODNet | 0.968／0.890／13 枚 | 0.954／0.831／12 枚 |
| MODNet 32ビット | 0.943／0.585／11 枚 | 0.930／0.576／12 枚 |
| 512 版、写真全体 | 0.916／0.000／14 枚 | 0.918／0.000／14 枚 |
| **512 版、範囲だけ** | **0.988／0.958／16 枚** | **0.972／0.847／15 枚** |

- 512 版は 1024 版と同じ重みなので、左の列は 512 版に有利。BEN2 と比べても順は同じ
- 写真全体を渡すと、ドールが小さい写真（001）で何も取れない。範囲だけにすると取れる
- 512 版（範囲だけ）は形が正確で、床の影や離れた物が残らない。細い毛は束になって粗く、暗い背景の色が付くことがある。毛先の自然さは MODNet のほうがよい写真もある
- U2-NetP＋MODNet は、U2-NetP が見落とした所（白い服の端）が欠けた写真がある（1219-113230-016）
- 時間と増えたメモリの最大（1 枚、CPU）：512 版 2.2s・2.4GB、1024 版 9.2s・10.3GB、MODNet 32ビット 0.3s・0.24GB。512 版でも BEN2（2.6GB）に近いので、iPhone で動くかは分からない

調べて外したもの：SubCut（15MB。CC BY-NC）、BiRefNet-V2_lite（16ビット 72MB だが、配布元の測定で GPU のメモリ 4.5GB。DINOv3 の条件も付く）、withoutBG Snap（奥行き・切り抜き・仕上げの 3 つで約 140MB、旧版）、Catrex Lite（配布元の成績が低い）、EdgeTAM・SlimSAM・EdgeSAM（場所を指定する型）。PP-MattingV2（36MB、人物用）は MODNet がだめなときの予備。

### iPhone で原因を分ける検証ページ（`small.html`。2026-12-24、PC のブラウザで確認）

写真を1枚選ぶと、U2-NetP（CPU）でドールの場所を見つけ、MODNet を4通りで順に動かして並べる。④を基準に、①〜③の違いを数字でも出す。

| | 計算 | 写真の縮め方 |
|---|---|---|
| ① 前回と同じ | 16ビット・GPU | ブラウザまかせで一度に縮める（`index.html` と同じ） |
| ② 縮め方を直す | 16ビット・GPU | 長辺 2048 にしてから、なめらかに縮める |
| ③ 32ビット | 32ビット・GPU | ②と同じ |
| ④ CPU（基準） | 32ビット・CPU | ②と同じ |

「512版も試す」は、U2-NetP が見つけた範囲だけを BiRefNet_lite の 512 版に渡す（⑤）。途中でページが開き直されても記録は残り、どこで止まったかが出る。

**iPhone での試し方**：`models/` に `u2netp.onnx`・`modnet-fp16.onnx`・`modnet.onnx`・`birefnet-lite-512-fp16.onnx` を置き、`python tools/dev-server.py --https` で起動して、iPhone の Safari で `/prototypes/ml-cutout/small.html` を開く（WebGPU には https が要る）。

**見方**：②だけが④と大きく違えば、GPU の 16ビットの計算が原因。②も③も違えば GPU の計算全体。①だけなら縮め方。どれも同じように悪ければ、モデルがその写真に弱い。

PC のブラウザ（Chromium 156、WebGPU）で、同じ 16 枚を試した結果（BiRefNet_lite 1024 との重なり）：

| | 平均 | 最低 | 0.95 以上 |
|---|---|---|---|
| ① | 0.968 | 0.884 | 13 枚 |
| ② | 0.967 | 0.889 | 13 枚 |
| ③・④ | 0.967 | 0.890 | 13 枚 |
| ⑤ | 0.982 | 0.893 | 15 枚 |

- ②〜④はほぼ同じで、Python の結果（0.968）とも合う。**PC の GPU では 16ビットでも質は落ちない**
- ⑤の 0.893 は、横に広がった袖を残した写真（1219-210818-013。Python では残らなかった）。渡す範囲のわずかな違いで変わる
- 時間：MODNet は GPU で 0.13〜0.25s（モデルを変えた最初は 4〜7s）、CPU（1 スレッド）で 1.6〜3s。U2-NetP は CPU で 2〜4s。⑤は準備 8〜16s と推論 3〜16s
- ⑤は `ort.all`（アプリと同じ JSEP）の WebGPU では動かない。GatherND のプログラムがエラーになり、何も取れない（onnxruntime-web 1.31.1）。同じ配布物の `ort.webgpu` なら動くので、⑤だけそちらを使う
- 3 つのウィンドウで同時に動かすと GPU が落ちた。1 つずつ動かす
- iPhone での結果は未確認
