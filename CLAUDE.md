# Doll Outing Atelier

## 仕様書

- 仕様の正本はこのリポジトリの [SPECIFICATION.md](SPECIFICATION.md)。機能の追加・変更の前に必ず確認する。
- `docs/history/` の旧仕様書（Doll Motion Atelier。3Dスキャン前提の旧構想）は経緯の記録であり、実装の根拠にしない。
- 実装で仕様を変える場合は、SPECIFICATION.md も同じ変更で更新する。画面の操作や文を変えたら [USER_MANUAL.md](USER_MANUAL.md) も直す。

## 方針（変えない前提）

- ビルド不要の静的 PWA（HTML / CSS / JavaScript）。iPhone の Safari を主な動作環境とする。
- 外部サービス・外部 API・CDN を使わない。フォントやライブラリも同梱する。写真・位置情報・撮影記録は端末内（IndexedDB / OPFS）にだけ保存し、サーバーへ送らない。
  - 例外は機械学習のファイル（モデルと onnxruntime-web）だけ。大きいのでリポジトリに入れず、版を固定したアドレス（Hugging Face・jsDelivr）から取り、SHA-256 を確かめてから端末に保存する。写真などは送らない。アドレスとハッシュは `js/depth-model.js`、決まりは SPECIFICATION.md の「機械学習のファイル」。同じファイルを GitHub のリリース `ml-files-1` に保管する。ほかの外部サービスや CDN は使わない。
- 書き出す画像には撮影情報（特に位置情報）を書き込まない。
- 3D は扱わない（スキャン・3Dモデルの読み込みはしない）。
- 写真はフォトライブラリまたはファイルAppから読み込む。ブラウザから直接撮影した写真は撮影情報が消えるため、背景・ドール写真の取得には使わない（アプリ内のカメラ映像は撮影ガイドの表示だけに使う）。

## 撮影情報（EXIF）について

- EXIF は自前のパーサーで読む（JPEG / HEIC / PNG の eXIf、Apple MakerNote の AccelerationVector）。実装は `js/exif.js`。
- 傾きの読み方・符号・持ち方ごとの基準角は SPECIFICATION.md の「傾きの読み方」に確定値がある。変えない。
- 写真アプリの被写体切り抜きで作った PNG には撮影情報が残らない。照合には元のドール写真を使う。
- 動作確認に使う実写の写真は位置情報を含むため、リポジトリに入れない（`test-photos/` は .gitignore 済み）。テストには位置情報を含まない合成データを使う。

## 構成

- MVP の機能は実装済み（ドール登録、撮影セット、写真の線での補助、撮影ガイド、照合、合成、書き出し）。GitHub Pages で main をそのまま公開している（push すると反映される）。MVP の範囲は SPECIFICATION.md の「開発ロードマップ」、ファイル構成は [README.md](README.md) を参照。
- `js/` のファイルは通常のスクリプト（ES モジュールではない）。1ファイルに1つの定数（`Exif`・`Camera` など）を作る。計算のファイルは画面（DOM）に依存させない。
- 起動: `python tools/dev-server.py` → http://localhost:8766/（iPhone でカメラやセンサーを使うときは `--https`）
- テスト: `node --test tests/`（追加のパッケージ不要）。`js/` の計算を変えたら実行する。
- アプリ名は仮称。名前は `js/app-info.js` の `APP_INFO` から取り、ほかのファイルに直接書かない（定数を参照できない `index.html` の `<title>` などと `manifest.webmanifest` は、一致をテストで確かめる）。
- アプリのファイル（HTML / CSS / JS / アイコンなど）を変えたら、`js/version.js` の `APP_VERSION` を上げる。ファイルを増やしたら `sw.js` の `ASSETS` にも加える（テストで確かめる）。localhost では毎回サーバーから取るので、公開と同じ動きは http://127.0.0.1:8766/ で確かめる。
