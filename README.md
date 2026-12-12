# Doll Outing Atelier（仮称）

本物のドールを外に連れ出さずに「ドールとのお出かけ写真」を作るための、撮影アシスタント Web アプリ（PWA）です。

外では iPhone 標準のカメラで風景（背景）だけを撮り、ドールは自宅で撮影して合成します。アプリは写真に残る撮影情報（焦点距離・日時・位置・カメラの向き・傾き）を読み取り、ドールの大きさ・光の向き・カメラの角度を計算して、背景に合う素材を撮れるよう導きます。写真も位置情報も端末の外には送りません。

## 状態

仕様策定と検証が済み、MVP の実装前です。アプリ本体はまだありません。

- 仕様：[SPECIFICATION.md](SPECIFICATION.md)（正本）
- 検証用ツール：[tools/exif-test/](tools/exif-test/)（写真の撮影情報がどこまで読めるかを確かめるページ）
- 経緯：[docs/history/](docs/history/)（旧構想「Doll Motion Atelier」の元の仕様書）

## Overview (English)

**Doll Outing Atelier** (working title) is a web app (PWA) that helps you make "outing photos" with your doll without taking the doll outside. You shoot only the background outdoors with the iPhone camera, photograph the doll at home, and composite the two. The app reads the shooting data stored in the photos (focal length, date, location, camera heading and tilt) to work out the doll's size, the direction of the sunlight and the camera angle, and guides you to shoot a doll photo that matches the background. Photos and location data never leave your device. The specification is in Japanese. Status: specification and verification done; implementation of the MVP has not started yet.

## ファイル構成

```
SPECIFICATION.md            仕様書（正本）
CLAUDE.md                   Claude Code 向けの作業ルール
tools/exif-test/index.html  撮影情報（EXIF）の確認ページ（単体で動く HTML）
docs/history/               旧構想の仕様書（参照用。実装の根拠にはしない）
```

## ライセンス

[MIT License](LICENSE)

Copyright (c) 2026 わらびもちサキュバス工房
