# Doll Life Atelier (ドール写真の合成アプリ)

<img src="icons/icon-192.png" width="120" alt="Doll Life Atelier のアイコン">

**うちの子が、生きている世界。**

![外で撮った背景と、家で撮ったドールを、1枚に合成した見本](docs/images/sample-composite.jpg)

![PC のアプリの合成の画面。左に見本、右に「大きさと向き」「消す・重ねる」「仕上げ」「トリミング」の操作が並ぶ](docs/images/screenshot-compose.jpg)

<sub>見本の背景とドールは、説明のために描いたイラストです。大きさ・影・色は、実際のアプリが写真と撮影情報から決めたものです。 / The sample background and doll are illustrations. The size, shadow and color were set by the actual app from the photos and their metadata.</sub>

## Overview (English)

**Doll Life Atelier** makes photos of the world your doll lives in, without taking the doll outside. You shoot only the background outdoors with the iPhone camera, photograph the doll at home, and composite the two into one picture.

- **Matched from the shooting data**: the app reads the focal length, date, location, camera heading and tilt stored in the background photo, and works out the doll's size, the direction of the sunlight and the camera angle.
- **Guided shooting**: the iPhone app overlays the background on the live camera view, so you can shoot a doll photo that already fits.
- **Real photos, not AI images**: the doll is always your own photo. Machine learning is used only to cut out the doll, estimate the depth of the background and select window glass, and it runs on your PC.
- **Private**: photos and location data never leave your own devices (your iPhone and, on the same Wi-Fi, your own PC). Only the model and runtime files are downloaded. Exported images contain no shooting data.

### Basic workflow

1. **Shoot the background** outdoors with the standard iPhone camera.
2. **Shoot the doll** at home: match the position, tilt and light with the guide in the iPhone app, then take the photo with the standard camera.
3. **Send both photos** to your PC over the same Wi-Fi.
4. **Cut out, place and finish** the doll on the PC: size, shadows, color and background blur.
5. **Export** a JPEG or PNG, and send it back to your iPhone if you like.

### Get the app

- **iPhone (shooting guide)**: open <https://warabimochi-succubus-atelier.github.io/doll-life-atelier/> in Safari and add it to the Home Screen. It works offline.
- **Windows PC (editing)**: download `DollLifeAtelier-X.Y.Z-win-x64.zip` from *Assets* on the [latest release](https://github.com/warabimochi-succubus-atelier/doll-life-atelier/releases/latest), unzip it, and run `DollLifeAtelier.exe`. It needs an internet connection. If Windows SmartScreen warns you, choose *More info* → *Run anyway*. You can also open [`pc.html`](https://warabimochi-succubus-atelier.github.io/doll-life-atelier/pc.html) in Chrome or Edge.

The app, the [manual](USER_MANUAL.md) and the [specification](SPECIFICATION.md) are in Japanese.

---

## 概要

ドールを撮影するアプリではなく、ドールが暮らす世界を写真にするアプリです。

外では iPhone 標準のカメラで風景（背景）だけを撮り、ドールは家で撮って、1枚の写真に合成します。本物のドールを外に連れ出す必要はありません。写真に残る撮影情報（焦点距離・日時・位置・カメラの向き・傾き）から、ドールの大きさ・光の向き・カメラの角度を計算し、背景に合うドール写真を撮れるように案内します。

### 基本の流れ

撮影は iPhone、編集と仕上げは PC で行います。

1. **iPhone**：外で、標準のカメラで背景を撮る
2. **iPhone**：アプリに背景を読み込み、**撮影ガイド** で位置・傾き・光を合わせてから、家で標準のカメラでドールを撮る
3. **iPhone**：**送る・受け取る** で、背景とドール写真を同じ Wi-Fi の PC へ送る
4. **PC**：**写真を取り込む** で背景とドール写真を組み合わせる（切り抜きは PC の中の機械学習で行います）
5. **PC**：大きさ・影・色を整えて **書き出す**。完成した画像は iPhone でも受け取れます

---

## 📥 使ってみる

### iPhone（撮影ガイド）

1. Safari で **<https://warabimochi-succubus-atelier.github.io/doll-life-atelier/>** を開きます
2. 共有ボタンから「ホーム画面に追加」を選び、次からはホーム画面のアイコンで開きます

- 一度開いて「設定」の「オフライン動作」が「準備できています」になれば、電波のない所でも使えます
- Safari とホーム画面のアイコンではデータの保存場所が分かれるので、先にホーム画面に追加するのがおすすめです

### PC に入れて使うアプリ（おすすめ）

1. [最新のリリース](https://github.com/warabimochi-succubus-atelier/doll-life-atelier/releases/latest) を開きます
2. **Assets** から `DollLifeAtelier-<版>-win-x64.zip` をダウンロードします（`Source code` は開発用なので不要です）
3. zip を右クリック →「すべて展開」で、好きな場所に展開します
4. 展開したフォルダの `DollLifeAtelier.exe` を開きます

- Windows 10・11（64ビット）で、インターネットにつながっているときに使います
- 「Windows によって PC が保護されました」と出たら、「詳細情報」→「実行」を押してください（署名していないアプリのため表示されます）
- ファイアウォールの許可をたずねられたら、「プライベート ネットワーク」だけを許可します（iPhone から写真を受け取るために要ります）
- 画面の更新は、アプリの中の「更新する」で済みます。zip の入れ直しが要るときは、アプリが知らせます。どちらも、登録したデータは残ります

### PC のブラウザ（インストール不要）

Chrome か Edge で **<https://warabimochi-succubus-atelier.github.io/doll-life-atelier/pc.html>** を開きます。

- 画面と操作は、PC に入れて使うアプリと同じです。切り抜きのモデルは BEN2 だけです
- iPhone からの受け取りには、別に [受け取りサーバー](tools/receive/README.md) を動かします。PC にある写真だけなら、なくても使えます
- データの保存場所は、PC に入れて使うアプリとは別です（「データの控え」で移せます）

iPhone 16 Plus と Windows 11 の PC で動作を確かめ、実際の写真で使いながら調整を続けています。

---

## 🌟 主な機能

### iPhone

- **撮影ガイド**：カメラの映像に背景を重ね、傾き・光の向き・撮る距離・ドールを置く位置を示します
- **送る・受け取る**：PC の QR コードを読んで写真を送り、完成した画像を受け取ります

### PC：組み合わせる・切り抜く

- **合う順に並べる**：背景とドール写真の撮影情報を比べ、傾きと倍率が合う順に候補を並べます。撮り直したほうがよいずれも知らせます
- **機械学習での切り抜き**：取り込んだドール写真を順に切り抜きます。PC に入れて使うアプリでは、BEN2 と BiRefNet_lite を選べます
- **残った物を消す**：消しブラシのほか、丸い台のドールスタンドをまとめて消せます
- **足りない情報を補う**：撮影情報が欠けた写真でも、写真に線を引いて、傾き・太陽の向き・カメラの高さ・坂を求められます

### PC：合成して仕上げる

- **大きさ**：「何cmの人として立たせるか」を選ぶと、置いた場所に合う大きさになります
- **影と光**：太陽の向きから作る影、曇りや室内の向きのない影、手で決める影。逆光の陰と光の縁も付けられます
- **色と輪郭**：背景と天候から決めた初めの値から、明るさ・色温度・縁の色かぶりなどを整えます
- **背景のぼかし**：足元はくっきり、遠くほどぼかします。奥行きの推定も使えます
- **見くらべて選ぶ**：大きさ・色・影・逆光を、並んだ見本から選んで決められます
- **手前に重ねる・窓の中に置く**：草や柱の奥、窓ガラスの奥にドールを置けます

### PC：残す

- **書き出し**：JPEG・PNG。トリミングと、まとめての書き出しにも対応します
- **できあがった写真**：書き出した写真を並べて見て、iPhone へ送れます
- **データの控え**：撮影セット・ドール・設定を1つの zip に書き出し、戻せます（控えには位置情報が入るので、人に渡さないでください）

---

## 🔒 写真と位置情報の扱い

- 写真も位置情報も、自分の端末（iPhone と、同じ Wi-Fi の自分の PC）の外には送りません。クラウドもアカウントも使いません
- 書き出す画像に、位置情報などの撮影情報は入りません
- 切り抜き・背景の奥行きの推定・窓ガラスの選択に使う機械学習も、PC の中で動きます。初めて使うときに、そのファイルだけを Hugging Face と jsDelivr からダウンロードします
- ドールは常に実写です。画像生成 AI は使いません

---

## 📖 ユーザーマニュアル

操作方法は [USER_MANUAL.md](USER_MANUAL.md) を参照してください。背景の選び方、家での撮り方、困ったときの直し方もあります。

---

## 🛠️ 開発

- 仕様：[SPECIFICATION.md](SPECIFICATION.md)（正本）
- 作業ルール：[CLAUDE.md](CLAUDE.md)
- 比べた案と経緯：[docs/](docs/)、開発の段階・検証・外した機能の記録と、旧構想「Doll Motion Atelier」の仕様書は [docs/history/](docs/history/)
- 試作と検証：[prototypes/](prototypes/)（本体とは別。結果は、それぞれの README か仕様書にあります）

### 🚀 起動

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

### 🧪 テスト

```bash
node --test tests/
```

main への push とプルリクエストでは、GitHub Actions が Python のテストも含めて自動で動かします（`.github/workflows/test.yml`）。公開はテストの結果を待たないので、main に入れる前にプルリクエストの結果を確かめます。

Node.js だけで動きます（追加のパッケージは不要）。受け取りサーバーや開発用サーバーを変えたときは、Python のテストも動かします。

```bash
python -m unittest discover -s tools/receive
python -m unittest discover -s tools
```

写真のデータはテストの中で組み立てた合成データで、実写の写真や実際の撮影場所は含みません。

### 写真の受け取りサーバー

iPhone で撮った写真を同じ Wi-Fi の PC へ送り、PC で仕上げた画像を iPhone に戻す道具です。PC に入れて使うアプリは同じ受け取りを中に持っているので、要るのは、PC のブラウザで使うときと開発のときだけです。同時には動かせません（同じ口を使うため）。

```bash
python tools/receive/receive.py
```

使い方・置き場所・口の一覧は [tools/receive/README.md](tools/receive/README.md)。テストは `python -m unittest discover -s tools/receive`。

### PC のアプリ

入口は `pc.html`、画面のファイルは `pc/` です（開発中は http://localhost:8766/pc.html）。計算と保存のファイル（`js/`）は iPhone のアプリと共通です。`pc.html` と `pc/` は iPhone の PWA のキャッシュに入れません（`sw.js` が扱わない）。ブラウザで使うときの保存場所（IndexedDB）は、同じサイトの `index.html` と共通です。

#### PC に入れて使うアプリ（Electron）

`electron/` は、公開している `pc.html` を開く外側です。写真の受け取り、機械学習での切り抜き、フォルダへの保存など、PC でしかできない部分だけを持ちます。画面の直しは main に push すると反映され、zip の作り直しが要るのは外側を変えたときだけです。作るには Node.js が要ります。

```bash
cd electron
npm ci                 # electron・electron-builder・onnxruntime-node などを入れる（node_modules/ はコミットしない）。onnxruntime-node のインストールのスクリプト（Linux の CUDA 向け）は止まっていてよい
node node_modules/electron/install.js   # npm がインストールのスクリプトを止める設定のときだけ。Electron 本体を取る（ハッシュを確かめる）
npm start              # 公開しているアプリを開く
npm run dist           # electron/dist/ に zip（Windows x64）を作る。GitHub のリリース（タグ pc-<版>）に置いて配る（SPECIFICATION.md の「配り方」）
```

手元のページで試すときは、`python tools/dev-server.py` を起動してから、環境変数 `DOA_DEV_URL=http://localhost:8766/pc.html` を付けて `npm start` します（zip にしたものでは使えません）。

### 公開

GitHub Pages で、main ブランチの内容をそのまま配信しています。main に push すると数分で反映されます。アプリのファイルを変えたときは、push の前に `js/version.js` の版を上げます（利用中の端末には「新しい版があります」と表示されます）。

### ファイル構成

<details>
<summary>ファイルの一覧を開く</summary>

```
SPECIFICATION.md            仕様書（正本）
USER_MANUAL.md              使い方
CLAUDE.md                   Claude Code 向けの作業ルール
index.html                  iPhone のアプリの入口（背景・撮影ガイド・ドール・送る・設定。PC で開くと pc.html を案内する）
pc.html                     PC のアプリの入口（画面の HTML はすべてここ）
pc/                         PC のアプリの画面。sw.js のキャッシュに入れない
  app.js                    画面の切り替え
  update-view.js            新しい版の知らせ
  repair.js                 新旧のファイルが混ざって止まったときの開き直し
  receive-view.js           写真を取り込む画面（受け取った写真と PC のファイル、組み合わせの候補、撮影セットでドール写真を選ぶ窓）
  receive.js                受け取りサーバーとのやり取り
  inbox.js                  PC のファイルから加えた写真の写しと、受け取った写真の縮小画像の保存
  guide-qr-view.js          iPhone の撮影ガイドを入れる QR コード
  line-view.js              写真に線を引く画面
  take-view.js              ドール写真のダイアログ
  foot-cut.js               足元が写真の下の端で切れていないかを、画像を読んで調べる
  pair-peek.js              マウスを合わせた撮影セットやドール写真（切り抜き前と後）を大きく出す
  cut-busy.js               切り抜いている間の、経った秒数
  cut-queue.js              ドール写真をまとめて切り抜く
  compose-view.js           合成の画面（配置、仕上げ、書き出し）
  photos-view.js            できあがった写真の画面
  outbox.js                 できあがった写真の保存（IndexedDB）と、iPhone への送り出し
  compose-switch.js         合成の画面の、ドール写真の切り替え
  compose-source.js         合成の画面の、元の写真を見る窓と、撮り直しの知らせ
  compose-pc.js             合成の画面のタブと注意の件数、書き出した画像を「できあがった写真」に並べること
  choice-view.js            大きさ・色・影・逆光のなじませを見くらべて選ぶ画面
  stand-view.js             丸い台のスタンドを消す窓
  batch-view.js             まとめて書き出す画面
  cutout-settings-view.js   設定の「機械学習での切り抜き」（PC に入れて使うアプリだけ）
  backup-view.js            設定の「データの控え」
  pc.css                    広い画面向けのスタイル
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
js/weather.js               背景写真から天候を推し量る計算（露出・太陽の高さ・空の色）
js/pad.js                   指で操作する Canvas の共通部分
js/set-view.js              撮影セットの画面（iPhone では背景の一覧と詳細で、メニュー名は「ドール撮影ガイド」。ドール写真の一覧と線を引く画面への入口は PC だけ）
js/guide.js                 撮影ガイドの計算と文（傾きの差、光の向き、撮る距離）
js/guide-view.js            撮影ガイドの画面（カメラ映像と背景の重ね合わせを WebGL で描く、水平線とドールを置く円柱）
js/overlay.js               撮影ガイドの重ね合わせの計算（背景の輪郭、映像の広げ方、ドールを置く円柱）
js/crop.js                  書き出す範囲のトリミングの計算
js/area.js                  手前に重ねる所の選び方（角をつないで囲む・近い色でつながる所）の計算
js/mask.js                  前景マスク（草・枝葉・柱などをドールの手前に重ねる）と、切り抜きの消しブラシの計算
js/align.js                 切り抜きが、元の写真のどこにあったかを探す計算
js/tint.js                  背景とドール写真の色から、合成の色温度の初めの値を推し量る計算
js/texture.js               ドールのくっきり具合を背景に合わせる計算（質感のなじませ。輪郭ごとぼかす）
js/stand.js                 切り抜きに残った、丸い台のスタンドを消す計算
js/doll-view.js             ドールの一覧と登録の画面
js/settings-view.js         設定の画面
js/about-view.js            「このアプリについて」の窓（左上のアプリ名から開く）
images/author-logo.webp     作者のロゴ（「このアプリについて」に出す）
js/qr-read.js               カメラの映像から QR コードを読む（PC の受け取りの窓の QR コード）
js/pc-link.js               PC の受け取りのページのアドレスの判定（家の中のアドレスだけを通す）
js/send-view.js             「送る・受け取る」の画面（QR コードを読み、PC の受け取りのページを枠の中に開く）
js/take.js                  ドール写真と切り抜きのペアの確認、背景との照合
js/compose.js               合成の計算（切り抜きの印、ドールの大きさと置き方）
js/finish.js                仕上げの計算（影、色合わせ、縁の色かぶり除去、ぼかし）
js/pane.js                  窓の中に置く計算（映り込みと部屋の明かりを足して、ガラスの範囲だけにドールを重ねる）
js/glass.js                 窓のガラスを枠とクリックで選ぶ計算（PC のアプリ）
js/glass-model.js           窓のガラスを選ぶモデルのファイルと、推論のスレッド（pc/glass-worker.js）とのやり取り
js/depth.js                 背景の奥行き（機械学習の推定）の計算：入力、しまい方、ぼかしの割合
js/depth-model.js           奥行きのモデルのファイルと推論
js/ml-files.js              機械学習のファイルの取り込み（版を固定し SHA-256 を確かめる）・保存と、推論の道具の読み込み（奥行き・切り抜き・窓のガラスで共通）
js/cutout.js                機械学習での切り抜きの計算：モデルの一覧、入力、出力から不透明さを作る
js/cutout-model.js          機械学習での切り抜きの推論（PC のアプリ）
js/photo.js                 写真のファイルの読み込みと縮小画像
js/imports.js               写真の取り込み（背景から撮影セットを作る、ドール写真と切り抜きを加える。iPhone と PC で共通）
js/pairing.js               背景とドール写真の組み合わせの候補（傾き・倍率が合う順、撮った順）
js/backup.js                データの控えの形（圧縮しない zip の書き出しと読み込み、目録。PC のアプリ）
js/qr.js                    QR コードを作る（PC のアプリで、iPhone の撮影ガイドのアドレスを出す。electron/qr.js と同じ作り）
js/layers.js                合成の描画（背景・影・ドールを重ねる）
js/scene.js                 合成の1枚：保存してある値と写真から、置いて、描いて、画像にする（画面にも保存場所にも依存しない）
js/choose.js                見くらべて選ぶときの候補の決め方（並べる値と、選んだ後に細かくする順。PC のアプリ）
js/batch.js                 まとめて書き出す：保存してある合成を順に画像にする（PC のアプリ）
js/cut-jobs.js              まとめて切り抜く順番待ち（PC のアプリ）
js/update.js                新しい版の確認の計算（版の比較と、ページが読むファイルの一覧。PC のアプリ）
js/history.js               「元に戻す」の記録（合成の置き方。PC のアプリ）
js/app.js                   画面の切り替え、更新の案内、前の版で残った編集のデータの片付け（iPhone のアプリ）
sw.js                       Service Worker（オフライン用）
manifest.webmanifest        PWA マニフェスト
icons/                      アイコン（icons/source/icon.png から作る。favicon と、画面の左上の face-96 は顔に寄せて切り出す。app.ico は exe のアイコン）
.github/workflows/test.yml  テストを自動で動かす設定（GitHub Actions）
tests/                      テスト（fixtures.js が合成データを組み立てる）
tools/dev-server.py         開発用のサーバー（--https で自己署名証明書を使う。--cert / --key で mkcert の証明書も使える）
tools/make-ico.ps1          exe のアイコン（icons/app.ico）を icons/icon-512.png から作る（Windows の PowerShell）
tools/exif-test/index.html  撮影情報（EXIF）の確認ページ（js/ のモジュールを使う）
electron/                   PC に入れて使うアプリの外側（Electron）
  main.js                   窓、守り、メニュー、起動
  preload.js                ページに渡す関数
  shell.js                  開ける場所と版の決まり
  offline.html              つながらないときの案内
  receive.js                写真の受け取り（tools/receive/receive.py と同じ口）
  receive.html・receive-preload.js  受け取りの窓
  qr.js                     QR コードを作る（js/qr.js と同じ作り）
  cutout.js                 機械学習での切り抜きの推論（onnxruntime-node の DirectML か CPU）
  cutout-process.js         切り抜きの推論を、窓を止めないように別のプログラムで動かす
  cutout-worker.js          その別のプログラム
  folder.js                 まとめて書き出すときのフォルダへの保存
  migrate.js                前の名前（Doll Outing Atelier）のフォルダからのデータの引き継ぎ
  package.json              版とビルドの設定
tools/receive/              写真の受け取りサーバー（receive.py）、iPhone の受け取りのページ（page.html）、PC で口を確かめるページ（check.html）、テスト
prototypes/                 試作と検証（本体とは別）
  receive-check/            iPhone と PC の間の写真の行き来
  send-check/               ホーム画面のアプリの中から PC の受け取りページを開けるか
  overlay-check/            撮影ガイドの重ね合わせ
  blend-check/              合成のなじませ方（Python での試作）
  rim-check/                光の縁（逆光で輪郭を光らせる）
  window-check/             閉まった窓の奥にドールを置く（本体には 0.83.0 で入れた。今の計算は js/pane.js）
  glass-pick/               窓のガラスを、枠とクリックで選ぶ補助（本体には 0.87.0 で入れた。今の計算は js/glass.js）
  height-check/             カメラの高さを 8th Wall Engine で測れるか（誤差が大きく、使わないと結論。node_modules と vendor/ はコミットしない）
  heic-depth/               HEIC に入っている奥行きを取り出せるか
  depth-check/              背景の奥行きの推定
  normal-check/             ドールの面の向きの推定
  harmonize-check/          色合わせの初めの値を機械学習で推し量れるか
  ml-cutout/                機械学習での切り抜き（モデルの比較、iPhone での検証ページ）
  dml-check/                切り抜きのモデルを Electron の外側で動かす（node_modules はコミットしない）
  stand-check/              丸い台のスタンドを消す計算を写真で確かめる
  rain-check/               雨の演出
  snow-cover/               積もった雪
  video-check/              短い動画
docs/                       比べた案と経緯の記録（決まったことは SPECIFICATION.md が正本）
  images/                   README に載せる見本の画像（イラスト。実写は使わない）
  history/                  開発の段階・検証・外した機能の記録と、旧構想の仕様書（参照用。実装の根拠にはしない）
```

</details>

---

## 📄 ライセンス

[MIT License](LICENSE) のもとで公開しています。ただし、アイコンの絵と作者のロゴは対象外です。

`prototypes/height-check/` が使う 8th Wall Engine（バイナリ版）は MIT License の対象外で、Niantic Spatial, Inc. の [XR Engine License Agreement](https://github.com/8thwall/engine/blob/main/LICENSE) に従います（リポジトリには含めず、npm から入れます）。

アイコンの絵（`icons/` の画像）と作者のロゴ（`images/author-logo.webp`）は MIT License の対象外です。無断での転載・再利用はご遠慮ください。

The icon artwork (images in `icons/`) and the author logo (`images/author-logo.webp`) are not covered by the MIT License. Please do not reuse them without permission.

Copyright (c) 2026 わらびもちサキュバス工房
