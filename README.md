# Doll Life Atelier

**うちの子が、生きている世界。** ドールを撮影するアプリではなく、ドールが暮らす世界を写真にするアプリです。

本物のドールを外に連れ出さずに「ドールとのお出かけ写真」を作るための、撮影アシスタント Web アプリ（PWA）です。

外では iPhone 標準のカメラで風景（背景）だけを撮り、ドールは自宅で撮影して合成します。アプリは写真に残る撮影情報（焦点距離・日時・位置・カメラの向き・傾き）を読み取り、ドールの大きさ・光の向き・カメラの角度を計算して、背景に合う素材を撮れるよう導きます。写真も位置情報も、自分の端末（iPhone と、同じ Wi-Fi の自分の PC）の外には送りません。

## 状態

MVP の機能がそろい、iPhone の実機で動作を確認しました。実際の写真で使いながら調整しています。

**撮影は iPhone、編集・仕上げは PC に分ける移行中です**（仕様の「iPhone と PC の役割」「PC への移行」、案と経緯は [docs/pc-iphone-plan.md](docs/pc-iphone-plan.md)）。

| | 動作環境 | 今 |
|---|---|---|
| iPhone | Safari（ホーム画面に追加した PWA）。撮影ガイド | 背景の読み込みと撮影ガイド、ドール、設定だけ（ドール写真・合成・書き出しは PC） |
| PC | Windows の Chrome・Edge（将来は Electron のアプリ）。編集・仕上げ | `pc.html`：受け取りから撮影セット・ドール写真・合成・書き出し・iPhone へ送るまで |
| 写真の行き来 | PC の受け取りサーバー（同じ Wi-Fi の中だけ） | [tools/receive/](tools/receive/) |

- アプリ：https://warabimochi-succubus-atelier.github.io/doll-life-atelier/
- 使い方：[USER_MANUAL.md](USER_MANUAL.md)
- 仕様：[SPECIFICATION.md](SPECIFICATION.md)（正本）
- 検証用ツール：[tools/exif-test/](tools/exif-test/)（写真の撮影情報がどこまで読めるかを確かめるページ）
- 試作：[prototypes/receive-check/](prototypes/receive-check/)（iPhone と PC の間の写真の行き来）、[prototypes/ml-cutout/](prototypes/ml-cutout/)（機械学習での切り抜き。PC のブラウザで BEN2 が動く）
- 検証用ページ：[prototypes/height-check/](prototypes/height-check/)（8th Wall Engine でカメラの高さを測れるかを確かめた。誤差が大きく使わないと結論。本体とは別。準備はその README）
- 経緯：[docs/history/](docs/history/)（旧構想「Doll Motion Atelier」の元の仕様書）

## Overview (English)

**Doll Life Atelier** is a web app (PWA) that helps you make "outing photos" with your doll without taking the doll outside. You shoot only the background outdoors with the iPhone camera, photograph the doll at home, and composite the two. The app reads the shooting data stored in the photos (focal length, date, location, camera heading and tilt) to work out the doll's size, the direction of the sunlight and the camera angle, and guides you to shoot a doll photo that matches the background. Photos and location data never leave your own devices (your iPhone and, on the same Wi-Fi, your own PC). The app is moving to a split where the iPhone handles shooting guidance and a PC (Chrome/Edge, later an Electron app) handles editing and finishing. The specification is in Japanese. Status: all MVP features are implemented and run on a real iPhone; tuning with real photos is ongoing. App: https://warabimochi-succubus-atelier.github.io/doll-life-atelier/

## 起動

```bash
python tools/dev-server.py
```

ブラウザで http://localhost:8766/ を開きます（撮影情報の確認ページは http://localhost:8766/tools/exif-test/）。

- **iPhone で確かめる**：PC と同じ Wi-Fi につなぎ、起動時に表示される「iPhone:」のアドレスを Safari で開きます。`http://` ではオフライン動作・カメラ映像・傾きのセンサーが使えないので、使うときは `--https` を付けて起動します（ポートは 8767）。

  ```bash
  python tools/dev-server.py --https
  ```

  初回に、この PC だけで使う自己署名証明書を `.dev-cert/` に作ります（openssl を使います。Git for Windows に付いているものでも動きます）。Safari に警告が出たら、アドレスが PC のものと同じことを確かめてから進みます。
- **公開と同じ動きを確かめる**：`localhost` では毎回サーバーからファイルを取ります。版ごとのキャッシュから返す公開時の動きは http://127.0.0.1:8766/ で確かめます。
- **PC で確かめる**：JPEG を使います。HEIC は PC のブラウザでは表示できないことがあります（撮影情報は読めます）。
- `test-photos/` と `.` で始まるファイルは、同じ Wi-Fi の端末から見えないよう配信しません。

## 写真の受け取りサーバー

iPhone で撮った写真を同じ Wi-Fi の PC へ送り、PC で仕上げた画像を iPhone に戻す道具です（撮影は iPhone、編集は PC に分ける移行の途中）。

```bash
python tools/receive/receive.py
```

使い方・置き場所・口の一覧は [tools/receive/README.md](tools/receive/README.md)。テストは `python -m unittest discover -s tools/receive`。

## PC のアプリ

PC の Chrome・Edge で `pc.html` を開きます（公開しているアプリの `pc.html`、開発中は http://localhost:8766/pc.html）。受け取りサーバーが受け取った写真を一覧にし、背景とドール写真を傾きと倍率が合う順に並べて、撮影セットに取り込みます。書き出した完成画像を、受け取りサーバーから iPhone へ送り出せます。撮影セット・線を引く・ドール写真・合成・ドール・設定も、PC の画面（左に画像、右に操作）で使えます。合成の画面で書き出した画像は、「iPhone へ送る」で受け取りサーバーの送り出しに直接置けます。

`pc.html` と `pc/` は iPhone の PWA のキャッシュに入れません（`sw.js` が扱わない）。保存場所（IndexedDB）は同じサイトの `index.html` と共通です。

### PC のアプリ（Electron）

公開している `pc.html` を開くだけの Electron の外側を `electron/` に置いています（「PC への移行」の 10。写真の受け取りと、機械学習での切り抜きの推論も中で動かす）。使う人向けの入れ方は USER_MANUAL.md の「PC の準備」。作るには Node.js が要ります。

```
cd electron
npm ci                 # electron・electron-builder・onnxruntime-node などを入れる（node_modules/ はコミットしない）。onnxruntime-node のインストールのスクリプト（Linux の CUDA 向け）は止まっていてよい
node node_modules/electron/install.js   # npm がインストールのスクリプトを止める設定のときだけ。Electron 本体を取る（ハッシュを確かめる）
npm start              # 公開しているアプリを開く
npm run dist           # electron/dist/ に zip（Windows x64）を作る。GitHub のリリース（タグ pc-<版>）に置いて配る（SPECIFICATION.md の「配り方」）
```

手元のページで試すときは、`python tools/dev-server.py` を起動してから、環境変数 `DOA_DEV_URL=http://localhost:8766/pc.html` を付けて `npm start` します（zip にしたものでは使えません）。

## 公開

GitHub Pages で、main ブランチの内容をそのまま配信しています。main に push すると数分で反映されます。アプリのファイルを変えたときは、push の前に `js/version.js` の版を上げます（利用中の端末には「新しい版があります」と表示されます）。

## テスト

```bash
node --test tests/
```

Node.js だけで動きます（追加のパッケージは不要）。写真のデータはテストの中で組み立てた合成データで、実写の写真や実際の撮影場所は含みません。

## ファイル構成

```
SPECIFICATION.md            仕様書（正本）
USER_MANUAL.md              使い方
CLAUDE.md                   Claude Code 向けの作業ルール
index.html                  画面（iPhone のアプリ：背景・撮影ガイド・ドール・設定。PC で開くと pc.html を案内する）
pc.html                     PC のアプリの入口（受け取った写真の取り込み、組み合わせの候補、送り出し）
pc/                         PC のアプリの画面の切り替え（app.js）、新しい版の知らせ（update-view.js）、新旧のファイルが混ざって止まったときの開き直し（repair.js）、受け取った写真の画面（receive-view.js）、写真に線を引く画面（line-view.js）、ドール写真の画面（take-view.js）、ドール写真をまとめて切り抜く（cut-queue.js）、設定の画面の機械学習での切り抜き（cutout-settings-view.js。PC に入れて使うアプリだけ）、設定の画面のデータの控え（backup-view.js）、iPhone の撮影ガイドを入れる QR コード（guide-qr-view.js）、基準にする物の一覧と登録の画面（ref-view.js）、合成の画面（compose-view.js。配置、仕上げ、書き出し）とその PC だけの部分（compose-pc.js。タブと iPhone へ送る）、動画のタブ（video-view.js）、大きさや色を見くらべて選ぶ画面（choice-view.js）、丸い台のスタンドを消す窓（stand-view.js）、まとめて書き出す画面（batch-view.js）、受け取りサーバーとのやり取り（receive.js）、広い画面向けのスタイル（pc.css）、飾りの文字の書体（fonts/。Zen Maru Gothic と Yomogi、ライセンスは *-OFL.txt）。sw.js のキャッシュに入れない
css/style.css               スタイル（ライト / ダーク、スマホは下にタブ）
js/app-info.js              アプリの名前（変えるときはここ）
js/version.js               アプリの版（画面の表示と Service Worker のキャッシュ名に使う）
js/exif.js                  撮影情報の読み取り（JPEG / HEIC / PNG、Apple MakerNote）
js/sun.js                   太陽の位置（NOAA）と、カメラから見た向き
js/camera.js                画角、画素単位の焦点距離 f、傾き、見下ろす角度
js/scale.js                 大きさガイド
js/life.js                  見立ての身長（何cmの人として立たせるか）
js/match.js                 背景写真とドール写真の撮影情報の照合
js/doll.js                  ドールの登録内容の確認
js/store.js                 端末内の保存（IndexedDB）
js/lines.js                 写真に引いた線からの計算（傾き、太陽の向き、カメラの高さ、地面の坂）
js/shot.js                  撮影セットの値のまとめ（撮影情報と手で補った値）と選択肢
js/story.js                 場面（その子が何をしているところか）の一覧と、姿勢・目線・カメラの位置の案内
js/weather.js               背景写真から天候を推し量る計算（露出・太陽の高さ・空の色）
js/pad.js                   指で操作する Canvas の共通部分
js/set-view.js              撮影セットの画面（iPhone では「背景」。ドール写真の一覧と線を引く画面への入口は PC だけ）
js/guide.js                 撮影ガイドの計算と文（傾きの差、光、布の色）
js/guide-view.js            撮影ガイドの画面（カメラ映像と背景の重ね合わせを WebGL で描く、水平線とドールを置く円柱）
js/overlay.js               撮影ガイドの重ね合わせの計算（背景の輪郭、映像の広げ方、ドールを置く円柱）
js/marker.js                基準にする物の角から、カメラの高さと坂を求める計算と、物の登録内容の確認
js/crop.js                  書き出す範囲の切り取りの計算
js/mask.js                  前景マスク（草や枝葉をドールの手前に重ねる）と、切り抜きの消しブラシの計算
js/front.js                 前景レイヤー（手前の花や枝のぼけ）の置き方とぼかし方の計算
js/plate.js                 実写の影（クリーンプレート）の取り出しと、切り抜きの位置合わせの計算
js/tint.js                  色の基準の色を測り、合成の明るさと色温度の初めの値を決める計算
js/texture.js               ドールのくっきり具合を背景に合わせる計算（質感のなじませ。輪郭ごとぼかす）
js/fall.js                  天気の演出の計算（降る雨の筋・しぶき・降る雪の粒・遠くのかすみ）
js/stand.js                 切り抜きに残った、丸い台のスタンドを消す計算
js/glass.js                 窓ガラスの計算（曇り・水滴・水滴の流れた跡）
js/look.js                  風合い（フィルム風の仕上げ）の計算（粒子・色あせ・色味・周辺を暗く）
js/deco.js                  飾り（写真の枠、ドールの縁取り、手書き風のスタンプと文字）の大きさ・形・描き方
js/doll-view.js             ドールの一覧と登録の画面
js/settings-view.js         設定の画面
js/qr-read.js               カメラの映像から QR コードを読む（PC の受け取りの窓の QR コード）
js/pc-link.js               PC の受け取りのページのアドレスの判定（家の中のアドレスだけを通す）
js/send-view.js             「送る」の画面（QR コードを読み、PC の受け取りのページを枠の中に開く）
js/take.js                  ドール写真と切り抜きのペアの確認、背景との照合
js/compose.js               合成の計算（切り抜きの印、ドールの大きさと置き方）
js/finish.js                仕上げの計算（影、色合わせ、縁の色かぶり除去、ぼかし）
js/depth.js                 背景の奥行き（機械学習の推定）の計算：入力、しまい方、ぼかしの割合
js/depth-model.js           奥行きのモデルのファイルと推論
js/ml-files.js              機械学習のファイルの取り込み（版を固定し SHA-256 を確かめる）・保存と、推論の道具の読み込み（奥行きと切り抜きで共通）
js/cutout.js                機械学習での切り抜きの計算：モデルの一覧、入力、出力から不透明さを作る
js/cutout-model.js          機械学習での切り抜きの推論（PC のアプリ）
js/key.js                   アプリ内での切り抜き（グリーンバック）の計算
js/photo.js                 写真のファイルの読み込みと縮小画像
js/imports.js               写真の取り込み（背景から撮影セットを作る、ドール写真と切り抜きを加える。iPhone と PC で共通）
js/pairing.js               背景とドール写真の組み合わせの候補（傾き・倍率が合う順、続けて撮ったまとまり）
js/backup.js                データの控えの形（圧縮しない zip の書き出しと読み込み、目録。PC のアプリ）
js/qr.js                    QR コードを作る（PC のアプリで、iPhone の撮影ガイドのアドレスを出す。electron/qr.js と同じ作り）
js/layers.js                合成の描画（背景・影・ドールを重ねる）
js/scene.js                 合成の1枚：保存してある値と写真から、置いて、描いて、画像にする（画面にも保存場所にも依存しない）
js/video.js                 合成から短い動画を作る：止まっている層を1回だけ描き、コマごとに置き場所と雨・雪を変えて、MP4 にする（PC のアプリ）
js/choose.js                見くらべて選ぶときの候補の決め方（並べる値と、選んだ後に細かくする順。PC のアプリ）
js/batch.js                 まとめて書き出す：保存してある合成を順に画像か動画にする（PC のアプリ）
js/cut-jobs.js              まとめて切り抜く順番待ち（PC のアプリ）
js/update.js                新しい版の確認の計算（版の比較と、ページが読むファイルの一覧。PC のアプリ）
js/history.js               「元に戻す」の記録（合成の置き方。PC のアプリ）
js/video-fx.js              動画の風合いと窓ガラス：静止画と同じ式を、コマごとに描く（WebGL2。PC のアプリ）
js/parallax.js              動画の「奥行きのある動き」：背景の1点ごとに、奥行きに応じて横へずらす（WebGL2。PC のアプリ）
js/camera-move.js           動画のカメラの動き（寄る・流す）と、背景だけをずらす動きの計算
js/motion.js                動画の雨・雪・しぶきの動きの計算（終わりで元に戻る）
js/mp4.js                   映像だけの MP4 を作る（日時や位置情報は入れない）
js/app.js                   画面の切り替え、更新の案内、撮影ガイドだけにした版での編集のデータの片付け（iPhone のアプリ）
sw.js                       Service Worker（オフライン用）
manifest.webmanifest        PWA マニフェスト
icons/                      アイコン（icons/source/icon.png から作る。favicon と、画面の左上の face-96 は顔に寄せて切り出す）
tests/                      テスト（fixtures.js が合成データを組み立てる）
tools/dev-server.py         開発用のサーバー（--https で自己署名証明書を使う。--cert / --key で mkcert の証明書も使える）
tools/exif-test/index.html  撮影情報（EXIF）の確認ページ（js/ のモジュールを使う）
electron/                   PC のアプリの外側（Electron）：窓・守り（main.js）、ページに渡す関数（preload.js）、開ける場所と版の決まり（shell.js）、つながらないときの案内（offline.html）、写真の受け取り（receive.js。tools/receive/receive.py と同じ口）とその窓（receive.html・receive-preload.js）、QR コード（qr.js）、機械学習での切り抜きの推論（cutout.js。onnxruntime-node の DirectML か CPU）、まとめて書き出すときのフォルダへの保存（folder.js）、前の名前のフォルダからのデータの引き継ぎ（migrate.js）、ビルドの設定（package.json）
tools/receive/              写真の受け取りサーバー（receive.py）、iPhone の受け取りのページ（page.html）、PC で口を確かめるページ（check.html）、テスト
prototypes/height-check/    カメラの高さの検証ページ（8th Wall Engine のバイナリ版。本体とは別。node_modules と vendor/ はコミットしない）
prototypes/overlay-check/   撮影ガイドの重ね合わせの試作（その場で合成・輪郭の線・左右に分けるなど。本体とは別）
prototypes/dml-check/       切り抜きのモデルを Electron の外側の DirectML と CPU で動かす試作（onnxruntime-node。node_modules はコミットしない）
prototypes/rain-check/      雨の演出（降る雨・濡れた地面・曇りガラス）を計算だけで描く試作（本体とは別）
prototypes/snow-cover/      地面や木に積もった雪を計算だけで描く試作（本体とは別）
prototypes/send-check/      ホーム画面のアプリの中から PC の受け取りページを開けるかを確かめる検証ページ（本体とは別）
prototypes/stand-check/     丸い台のスタンドを消す計算を、写真で確かめる道具と結果（計算は本体の js/stand.js）
prototypes/video-check/     雨や雪が降り続ける動画と、ゆっくり寄る・流す動画、奥行きのある動きの動画（MP4）を、ブラウザの中だけで作る試作（本体とは別）
docs/history/               旧構想の仕様書（参照用。実装の根拠にはしない）
```

## ライセンス

[MIT License](LICENSE)

`prototypes/height-check/` が使う 8th Wall Engine（バイナリ版）は MIT License の対象外で、Niantic Spatial, Inc. の [XR Engine License Agreement](https://github.com/8thwall/engine/blob/main/LICENSE) に従います（リポジトリには含めず、npm から入れます）。

アイコンの絵（`icons/` の画像）は MIT License の対象外です。無断での転載・再利用はご遠慮ください。

The icon artwork (images in `icons/`) is not covered by the MIT License. Please do not reuse it without permission.

Copyright (c) 2026 わらびもちサキュバス工房
