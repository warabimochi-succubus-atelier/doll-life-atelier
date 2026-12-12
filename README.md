# Doll Outing Atelier（仮称）

本物のドールを外に連れ出さずに「ドールとのお出かけ写真」を作るための、撮影アシスタント Web アプリ（PWA）です。

外では iPhone 標準のカメラで風景（背景）だけを撮り、ドールは自宅で撮影して合成します。アプリは写真に残る撮影情報（焦点距離・日時・位置・カメラの向き・傾き）を読み取り、ドールの大きさ・光の向き・カメラの角度を計算して、背景に合う素材を撮れるよう導きます。写真も位置情報も端末の外には送りません。

## 状態

MVP を段階に分けて実装中です。撮影情報の読み取りや大きさの計算（`js/`）とそのテストができていて、アプリの画面はまだありません。

- 仕様：[SPECIFICATION.md](SPECIFICATION.md)（正本）
- 検証用ツール：[tools/exif-test/](tools/exif-test/)（写真の撮影情報がどこまで読めるかを確かめるページ）
- 経緯：[docs/history/](docs/history/)（旧構想「Doll Motion Atelier」の元の仕様書）

## Overview (English)

**Doll Outing Atelier** (working title) is a web app (PWA) that helps you make "outing photos" with your doll without taking the doll outside. You shoot only the background outdoors with the iPhone camera, photograph the doll at home, and composite the two. The app reads the shooting data stored in the photos (focal length, date, location, camera heading and tilt) to work out the doll's size, the direction of the sunlight and the camera angle, and guides you to shoot a doll photo that matches the background. Photos and location data never leave your device. The specification is in Japanese. Status: specification and verification done; the MVP is being implemented in stages. The calculation modules are done; the app UI does not exist yet.

## 起動

```bash
python tools/dev-server.py
```

今は撮影情報の確認ページだけを開けます：http://localhost:8766/tools/exif-test/

- **iPhone で確かめる**：PC と同じ Wi-Fi につなぎ、起動時に表示される `http://<PC の IP アドレス>:8766/tools/exif-test/` を Safari で開きます。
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
js/app-info.js              アプリの名前（仮称。変えるときはここ）
js/version.js               アプリの版
js/exif.js                  撮影情報の読み取り（JPEG / HEIC / PNG、Apple MakerNote）
js/sun.js                   太陽の位置（NOAA）と、カメラから見た向き
js/camera.js                画角、画素単位の焦点距離 f、傾き、見下ろす角度
js/scale.js                 大きさガイド
js/match.js                 背景写真とドール写真の撮影情報の照合
tests/                      テスト（fixtures.js が合成データを組み立てる）
tools/dev-server.py         開発用のサーバー
tools/exif-test/index.html  撮影情報（EXIF）の確認ページ（js/ のモジュールを使う）
docs/history/               旧構想の仕様書（参照用。実装の根拠にはしない）
```

## ライセンス

[MIT License](LICENSE)

Copyright (c) 2026 わらびもちサキュバス工房
