# Doll Life Atelier

## 仕様書

- 仕様の正本はこのリポジトリの [SPECIFICATION.md](SPECIFICATION.md)。機能の追加・変更の前に必ず確認する。
- `docs/history/` は経緯の記録（開発の段階・検証・外した機能と、3Dスキャン前提の旧構想 Doll Motion Atelier の仕様書）であり、実装の根拠にしない。済んだ段階や外した機能のくわしい経緯は、SPECIFICATION.md でなくここに書く。
- 実装で仕様を変える場合は、SPECIFICATION.md も同じ変更で更新する。画面の操作や文を変えたら [USER_MANUAL.md](USER_MANUAL.md) も直す。

## 方針（変えない前提）

- 撮影は iPhone、編集・仕上げは PC に分ける（SPECIFICATION.md の「iPhone と PC の役割」。案と経緯は `docs/pc-iphone-plan.md`）。iPhone のアプリは撮影ガイドと PC への送信だけにした。
  - iPhone：撮影ガイドの PWA。ビルド不要の静的 PWA（HTML / CSS / JavaScript）で、iPhone の Safari で動かす。ガイドはフォトライブラリから写真を直接読んで作り、PC からデータを受け取らない（オフラインで動く）。
  - PC：編集・仕上げのアプリ。Windows に入れて使う Electron のアプリ（リリースの zip）と、Chrome・Edge で `pc.html` を開く形がある。画面と計算はどちらも GitHub Pages から読み、Electron の外側には受け取り・ファイル・GPU だけを入れる。署名はしない（zip で配る）。「ビルド不要」は iPhone の PWA に向けた決まり。Electron の外側（`electron/`）は Node.js・npm・electron-builder でビルドしてよい（`node_modules/` と作った zip はコミットしない）。決めた形は SPECIFICATION.md の「PC のアプリ（編集・仕上げ）」、比べた案は `docs/electron-plan.md`。
  - 入口（ページ）は iPhone 用と PC 用に分け、iPhone の PWA のキャッシュに PC 用のファイルを入れない。計算のファイル（`js/`）は共通にする。
- 外部サービス・外部 API・CDN を使わない。フォントやライブラリも同梱する。写真・位置情報・撮影記録は自分の端末（iPhone と自分の PC）の中にだけ保存し、インターネットのサーバーへ送らない。
  - 例外：写真は、同じネットワークにある自分の PC（受け取りサーバー）にだけ送れる。起動のたびに作る番号が合う通信だけを受け付け、PC のアプリが写真を読む口は PC の中（`127.0.0.1`）だけで開く。位置情報の入った画像は iPhone へ送り出さない。決まりは SPECIFICATION.md の「自分の PC への写真の送信」、受け取りサーバーは `electron/receive.js` と `tools/receive/`（口と決まりは同じ。変えるときは両方を直す。試作は `prototypes/receive-check/`）。受け取りサーバーは別の道具で、「ビルド不要」の決まりの外。
  - 外部サービスの例外は機械学習のファイル（モデルと onnxruntime-web）だけ。大きいのでリポジトリに入れず、版を固定したアドレス（Hugging Face・jsDelivr）から取り、SHA-256 を確かめてから端末に保存する。写真などは送らない。アドレスとハッシュは `js/ml-files.js`・`js/depth-model.js`・`js/cutout.js`・`js/glass-model.js`、決まりは SPECIFICATION.md の「機械学習のファイル」。同じファイルを GitHub のリリース `ml-files-1` に保管する。ほかの外部サービスや CDN は使わない。
- 書き出す画像には撮影情報（特に位置情報）を書き込まない。
- 3D は扱わない（スキャン・3Dモデルの読み込みはしない）。
- 写真は iPhone のフォトライブラリまたはファイルAppから読み込む（PC へは受け取りサーバーで送る。HEIC は JPEG に変わるが撮影情報は残る）。ブラウザから直接撮影した写真は撮影情報が消えるため、背景・ドール写真の取得には使わない（アプリ内のカメラ映像は撮影ガイドの表示だけに使う）。

## 撮影情報（EXIF）について

- EXIF は自前のパーサーで読む（JPEG / HEIC / PNG の eXIf、Apple MakerNote の AccelerationVector）。実装は `js/exif.js`。
- 傾きの読み方・符号・持ち方ごとの基準角は SPECIFICATION.md の「傾きの読み方」に確定値がある。変えない。
- 写真アプリの被写体切り抜きで作った PNG には撮影情報が残らない。照合には元のドール写真を使う。
- 動作確認に使う実写の写真は位置情報を含むため、リポジトリに入れない（`test-photos/` は .gitignore 済み）。テストには位置情報を含まない合成データを使う。

## 構成

- MVP の機能は実装済み（ドール登録、撮影セット、写真の線での補助、撮影ガイド、照合、合成、書き出し）。GitHub Pages で main をそのまま公開している（push すると反映される）。MVP の範囲は `docs/history/roadmap.md`、ファイル構成は [README.md](README.md) を参照。iPhone のアプリの入口は `index.html`、PC のアプリの入口は `pc.html`（画面は `pc/`、Electron の外側は `electron/`）。PC への移行は終わっていて、段階の記録は `docs/history/roadmap.md` の「PC への移行」。
- `js/` のファイルは通常のスクリプト（ES モジュールではない）。1ファイルに1つの定数（`Exif`・`Camera` など）を作る。計算のファイルは画面（DOM）に依存させない。
- 起動: `python tools/dev-server.py` → http://localhost:8766/（iPhone でカメラやセンサーを使うときは `--https`）
- テスト: `node --test tests/`（追加のパッケージ不要）。`js/` の計算を変えたら実行する。受け取りサーバー（`tools/receive/`）を変えたら `python -m unittest discover -s tools/receive` も、開発用サーバー（`tools/dev-server.py`）を変えたら `python -m unittest discover -s tools` も実行する。main への push とプルリクエストでは GitHub Actions がすべてを動かす（`.github/workflows/test.yml`）。公開（GitHub Pages）はテストの結果を待たない。
- アプリ名は Doll Life Atelier（2026年12月25日に決めた。それまでの仮称は Doll Outing Atelier）。名前は `js/app-info.js` の `APP_INFO` から取り、ほかのファイルに直接書かない（定数を参照できない `index.html` の `<title>` などと `manifest.webmanifest` は、一致をテストで確かめる）。
- アプリのファイル（HTML / CSS / JS / アイコンなど）を変えたら、`js/version.js` の `APP_VERSION` を上げる。ファイルを増やしたら `sw.js` の `ASSETS` にも加える（テストで確かめる）。PC のアプリの入口 `pc.html` と画面のファイル `pc/` は `ASSETS` に入れず、Service Worker にも扱わせない（iPhone の PWA のキャッシュに PC 用のファイルを入れない）。localhost では毎回サーバーから取るので、公開と同じ動きは http://127.0.0.1:8766/ で確かめる。
