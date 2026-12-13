# Doll Outing Atelier（仮称）

本物のドールを外に連れ出さずに「ドールとのお出かけ写真」を作るための、撮影アシスタント Web アプリ（PWA）です。

外では iPhone 標準のカメラで風景（背景）だけを撮り、ドールは自宅で撮影して合成します。アプリは写真に残る撮影情報（焦点距離・日時・位置・カメラの向き・傾き）を読み取り、ドールの大きさ・光の向き・カメラの角度を計算して、背景に合う素材を撮れるよう導きます。写真も位置情報も端末の外には送りません。

## 状態

MVP を段階に分けて実装中です。計算の部分と、アプリの土台、ドールの登録、背景写真の読み込みと撮影セット、撮影ガイド、ドール写真の読み込みと背景との照合、合成（配置、影、色合わせ、縁の補正、背景ぼかし、書き出し）までできています。

- 仕様：[SPECIFICATION.md](SPECIFICATION.md)（正本）
- 検証用ツール：[tools/exif-test/](tools/exif-test/)（写真の撮影情報がどこまで読めるかを確かめるページ）
- 経緯：[docs/history/](docs/history/)（旧構想「Doll Motion Atelier」の元の仕様書）

## Overview (English)

**Doll Outing Atelier** (working title) is a web app (PWA) that helps you make "outing photos" with your doll without taking the doll outside. You shoot only the background outdoors with the iPhone camera, photograph the doll at home, and composite the two. The app reads the shooting data stored in the photos (focal length, date, location, camera heading and tilt) to work out the doll's size, the direction of the sunlight and the camera angle, and guides you to shoot a doll photo that matches the background. Photos and location data never leave your device. The specification is in Japanese. Status: specification and verification done; the MVP is being implemented in stages. The calculation modules, the app shell (offline support, local storage), doll registration, importing background photos, the shooting guide, and importing doll photos with the match check, and compositing (placement, shadows, color matching, edge cleanup, background blur and export) are done.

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

## テスト

```bash
node --test tests/
```

Node.js だけで動きます（追加のパッケージは不要）。写真のデータはテストの中で組み立てた合成データで、実写の写真や実際の撮影場所は含みません。

## ファイル構成

```
SPECIFICATION.md            仕様書（正本）
CLAUDE.md                   Claude Code 向けの作業ルール
index.html                  画面
css/style.css               スタイル（ライト / ダーク、スマホは下にタブ）
js/app-info.js              アプリの名前（仮称。変えるときはここ）
js/version.js               アプリの版（画面の表示と Service Worker のキャッシュ名に使う）
js/exif.js                  撮影情報の読み取り（JPEG / HEIC / PNG、Apple MakerNote）
js/sun.js                   太陽の位置（NOAA）と、カメラから見た向き
js/camera.js                画角、画素単位の焦点距離 f、傾き、見下ろす角度
js/scale.js                 大きさガイド
js/match.js                 背景写真とドール写真の撮影情報の照合
js/doll.js                  ドールの登録内容の確認
js/store.js                 端末内の保存（IndexedDB）
js/shot.js                  撮影セットの値のまとめ（撮影情報と手で補った値）と選択肢
js/set-view.js              撮影セットの画面
js/guide.js                 撮影ガイドの計算と文（傾きの差、光、布の色）
js/guide-view.js            撮影ガイドの画面（カメラ映像、背景の重ね表示）
js/take.js                  ドール写真と切り抜きのペアの確認、背景との照合
js/compose.js               合成の計算（切り抜きの印、ドールの大きさと置き方）
js/finish.js                仕上げの計算（影、色合わせ、縁の色かぶり除去、ぼかし）
js/photo.js                 写真のファイルの読み込みと縮小画像
js/take-view.js             ドール写真の画面
js/layers.js                合成の描画（背景・影・ドールを重ねる）
js/compose-view.js          合成の画面（配置、仕上げ、書き出し）
js/app.js                   画面の切り替え、ドール、設定、更新の案内
sw.js                       Service Worker（オフライン用）
manifest.webmanifest        PWA マニフェスト
icons/                      アイコン（仮。icons/source/icon.svg から作る）
tests/                      テスト（fixtures.js が合成データを組み立てる）
tools/dev-server.py         開発用のサーバー（--https で自己署名証明書を使う）
tools/exif-test/index.html  撮影情報（EXIF）の確認ページ（js/ のモジュールを使う）
docs/history/               旧構想の仕様書（参照用。実装の根拠にはしない）
```

## ライセンス

[MIT License](LICENSE)

Copyright (c) 2026 わらびもちサキュバス工房
