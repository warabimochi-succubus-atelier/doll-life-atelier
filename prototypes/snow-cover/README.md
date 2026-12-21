# 積もる雪の試作

地面や木に積もった雪を、素材の画像を使わずに計算で描けるかを確かめる（2026年12月21日）。本体とは別。外部のファイルは使わない。降る雪だけは本体の `js/fall.js` を使う。

## 使い方

1. `python tools/dev-server.py` を動かし、http://localhost:8766/prototypes/snow-cover/ を開く
2. 背景と切り抜き（透過 PNG）を選び、「描く」を押す
   - 塗る所・地平線の高さ・ドールの位置は、`index.html` の `SCENES` に背景ごとに手で書く（背景のファイル名から `bg_` を取った名前で選ぶ）
   - 塗り方や厚さは、コンソールから `draw('sakamichi', { level: 0.45, depth: 50, dust: true, fall: 45 })` のように変える

## 結果

結果をもとに、0.57.0 で本体に入れた（`js/snow.js`）。決めた形は SPECIFICATION.md の「積もる雪」に書いた。
