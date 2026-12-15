# カメラの高さの検証ページ（8th Wall）

撮影時のカメラの地面からの高さを、8th Wall Engine のバイナリ版（SLAM と Absolute Scale）で取れるかを確かめるための検証ページです。メジャーで測った高さと、8th Wall が出す高さを比べます。本体のアプリ（リポジトリのルート）とは別のもので、本体からは使いません。

- 本体の仕様：[SPECIFICATION.md](../../SPECIFICATION.md) の「カメラの高さ」
- 8th Wall のドキュメント：https://8thwall.org/docs/engine/overview

## 何を表示するか

- カメラの地面からの高さ（cm、小数1桁）＝ Absolute Scale でのカメラの y 座標（メートル）× 100
- 上下の傾き（マイナスが下向き）と左右の傾き（右に傾けるとマイナス）。符号は本体の「傾きの読み方」と同じ。真上・真下に近い（±80° を超える）ときは左右を出さない
- トラッキングの状態：正常（`NORMAL`）／初期化中（`LIMITED` + `INITIALIZING`）／不安定（そのほかの `LIMITED`）
- 生の y と、起動（リセット）直後の y

### 高さを「カメラの y」とした理由と、確かめること

8th Wall のドキュメント（`XrController.configure` の `scale`）には、`'absolute'` では「カメラなどの位置をメートルで返す」「y の位置はカメラの地面からの実際の高さによって決まる」とあります。ただし**地面が y=0 だとは明記されていません**。また、Absolute Scale の準備ができたことを知らせるイベントや値も見当たりません。

そこで y をそのまま高さとして表示し、生の値も CSV に残して実測と比べます。

- 差がどの高さでもほぼ同じ → 地面が y=0 からずれている。y − ずれ を高さにすればよい
- 比（表示 ÷ 実測）がほぼ同じ → 縮尺がずれている（Absolute Scale が効いていない可能性）
- どちらでもなくばらつく → トラッキングの精度の問題。動かし方や地面の模様で変わるか確かめる

## 準備（PC：Windows）

Node.js（npm）と Python が要ります。

1. 8th Wall Engine を入れる。版は `1.0.0` に固定しています。入れ終わると、`node_modules` の dist 一式が `vendor/xr/` にコピーされます（約 30MB。コミットしません）

   ```powershell
   cd prototypes/height-check
   npm ci
   ```

   コピーし直すときは `npm run copy-engine`。

2. リポジトリのルートで、開発サーバーを https で起動する

   ```powershell
   python tools/dev-server.py --https
   ```

3. iPhone を PC と同じ Wi-Fi につなぎ、Safari で `https://<起動時に表示される iPhone: のアドレス>/prototypes/height-check/` を開く（ポートは 8767）

## iPhone で https を開く（証明書）

iPhone のカメラは https でないと使えません。方法は2つあります。まず A を試し、カメラが動かなければ B にします。

### A. 自己署名証明書のまま進む（設定は要りません）

`--https` を付けると、開発サーバーがこの PC だけで使う自己署名証明書を `.dev-cert/` に作ります。

1. Safari で開くと「接続はプライベートではありません」と出る
2. アドレスが PC のものと同じことを確かめる
3. 「詳細を表示」→「このWebサイトを閲覧」→ もう一度「Webサイトを閲覧」で進む

本体の撮影ガイドは、この方法で iPhone のカメラ映像を使えています。

### B. mkcert で作った証明書を iPhone に信頼させる

1. PC に mkcert を入れ、この PC だけの認証局を作る

   ```powershell
   winget install FiloSottile.mkcert
   mkcert -install
   ```

2. PC の IP アドレス用の証明書を `.dev-cert/` に作る（`192.168.x.x` は開発サーバーが表示する iPhone のアドレス）

   ```powershell
   mkcert -cert-file .dev-cert/mkcert.pem -key-file .dev-cert/mkcert-key.pem 192.168.x.x localhost 127.0.0.1
   ```

3. 作った証明書で起動する

   ```powershell
   python tools/dev-server.py --cert .dev-cert/mkcert.pem --key .dev-cert/mkcert-key.pem
   ```

4. 認証局の証明書（`rootCA.pem`）を iPhone に送る
   - 場所は `mkcert -CAROOT` で表示されるフォルダ
   - **送るのは `rootCA.pem` だけ**。同じフォルダの `rootCA-key.pem` は秘密鍵なので、決して送らず、コミットもしない
   - 送り方の例：自分宛てのメールに添付する、iCloud Drive（Windows 版）に入れる
5. iPhone で `rootCA.pem` を開き、プロファイルを入れる
   - メールなら添付を、ファイルAppなら `rootCA.pem` をタップ →「プロファイルがダウンロードされました」と出る
   - 「設定」→「一般」→「VPNとデバイス管理」→ ダウンロードしたプロファイル（mkcert …）→「インストール」
6. 信頼を有効にする
   - 「設定」→「一般」→「情報」→「証明書信頼設定」→ mkcert の証明書をオンにする
7. Safari で `https://192.168.x.x:8767/prototypes/height-check/` を開く。警告が出なければ完了

使い終わったら、iPhone の「VPNとデバイス管理」からプロファイルを削除できます。PC の IP アドレスが変わったら、2 からやり直します。

## 使い方

1. 「カメラを起動」をタップし、カメラと動きのセンサーの使用を許可する
2. 黄色い案内が出ている間は、iPhone をゆっくり左右に動かし、床や地面の模様を映す。状態が「正常」になるまで待つ
   - ドキュメントには、起動時に必要な動作は書かれていません。案内は目安です
3. 測りたい高さで iPhone を止め、「記録」をタップする
4. メジャーで、**地面からレンズの中心まで**の高さを測る
5. 「一覧」を開き、その行の「実測」に cm で入れる。「メモ」には床・テーブルなどを書く
6. 「CSV を保存」で一覧を書き出す（ファイルAppに保存できます）

「リセット」は `XR8.XrController.recenter()` を呼び、トラッキングをやり直します。

### 試す高さの例

| 場面 | 高さの目安 | メモ |
|---|---|---|
| ドール目線（低い） | 10〜30cm | iPhone を地面に立てる（約15cm）、低い台に載せる |
| ひざより低く | 約40cm | |
| しゃがむ | 約70cm | |
| テーブルの上 | 70〜80cm + α | テーブルの高さも測っておく |
| 立って | 約145cm | |

- 同じ高さで、起動し直して何回か記録すると、ばらつきが分かります
- 起動した高さと違う高さに動かしてから記録したもの、起動した高さのまま記録したもの、の両方を残します（起動時の高さを仮に決めているだけ、という可能性を見分けるため）
- 模様の少ない床、暗い所、屋外の地面でも試します

## 外へ通信していないことの確かめ方

`index.html` の CSP で、読み込み・通信を同じサーバーだけに限っています。8th Wall Engine が外へ通信しようとすると止め、画面の下に赤い帯で出し、開発サーバーの画面にも `[CSP] 止めた読み込み・通信: …` と出します。「このページについて」にも件数が出ます。

Windows では Safari の Web インスペクタが使えないので、この方法で確かめます。何も出なければ、外へは通信していません（止めたせいで動かない場合も、ここに出ます）。

## ライセンス（8th Wall Engine バイナリ版）

- 著作権：Copyright © 2026 Niantic Spatial, Inc. All rights reserved.
- 使用条件：XR Engine License Agreement（[原文](https://github.com/8thwall/engine/blob/main/LICENSE)。`npm ci` の後は `vendor/xr/LICENSE` にもある）
- ページの「このページについて」と、画面の右下に表示しています
- 守ること：配布元のままの形で使う（変更・リバースエンジニアリングをしない）、表示を消さない
- 注意：無料・非商用でアプリの一部として使うことはドキュメントで認められています。一方で、ライセンスは取り消せるもので、5日前の通知で終了できます。本体に入れるかは、検証の結果と合わせて改めて判断します
- オープンソース版（MIT）には SLAM がないので、このページはバイナリ版を使います

## ファイル

| ファイル | 内容 |
|---|---|
| `index.html` | 画面。CSP と 8th Wall の表示 |
| `height-check.js` | 8th Wall の起動、表示、記録、CSV |
| `pose.js` | 高さ・傾きの計算と CSV の組み立て（画面に依存しない。`tests/height-check-pose.test.js`） |
| `style.css` | 見た目 |
| `package.json` / `package-lock.json` | `@8thwall/engine-binary` 1.0.0 に固定 |
| `scripts/copy-engine.mjs` | dist を `vendor/xr/` にコピーする |
| `vendor/xr/` | コピーした 8th Wall Engine（コミットしない） |
