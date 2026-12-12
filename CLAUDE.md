# Doll Outing Atelier

## 仕様書

- 仕様の正本はこのリポジトリの [SPECIFICATION.md](SPECIFICATION.md)。機能の追加・変更の前に必ず確認する。
- `docs/history/` の旧仕様書（Doll Motion Atelier。3Dスキャン前提の旧構想）は経緯の記録であり、実装の根拠にしない。
- 実装で仕様を変える場合は、SPECIFICATION.md も同じ変更で更新する。

## 方針（変えない前提）

- ビルド不要の静的 PWA（HTML / CSS / JavaScript）。iPhone の Safari を主な動作環境とする。
- 外部サービス・外部 API・CDN を使わない。フォントやライブラリも同梱する。写真・位置情報・撮影記録は端末内（IndexedDB / OPFS）にだけ保存し、サーバーへ送らない。
- 書き出す画像には撮影情報（特に位置情報）を書き込まない。
- 3D は扱わない（スキャン・3Dモデルの読み込みはしない）。
- 写真はフォトライブラリまたはファイルAppから読み込む。ブラウザから直接撮影した写真は撮影情報が消えるため、背景・ドール写真の取得には使わない（アプリ内のカメラ映像は撮影ガイドの表示だけに使う）。

## 撮影情報（EXIF）について

- EXIF は自前のパーサーで読む（JPEG / HEIC / PNG の eXIf、Apple MakerNote の AccelerationVector）。たたき台は `tools/exif-test/index.html` の解析部分。
- 傾きの読み方・符号・持ち方ごとの基準角は SPECIFICATION.md の「傾きの読み方」に確定値がある。変えない。
- 写真アプリの被写体切り抜きで作った PNG には撮影情報が残らない。照合には元のドール写真を使う。
- 動作確認に使う実写の写真は位置情報を含むため、リポジトリに入れない（`test-photos/` は .gitignore 済み）。テストには位置情報を含まない合成データを使う。

## 構成

- 実装はまだない。MVP の範囲は SPECIFICATION.md の「開発ロードマップ」を参照。
