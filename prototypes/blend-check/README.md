# 合成のなじませ処理の試作（blend-check）

アプリ本体とは別の、Python での検証用コード。生成AIは使わず、OpenCV と numpy だけで動く。
何を本体に取り込むかは [docs/blend-handoff.md](../../docs/blend-handoff.md) を参照。

## 動かし方

```bash
pip install -r prototypes/blend-check/requirements.txt
python prototypes/blend-check/compose.py prototypes/blend-check/scenes/kusa.json -o out.jpg --naive naive.jpg
```

写真は `test-photos/blend/`（Git の対象外）から読む。別の場所なら `--photos` で指定する。

| ファイル | 内容 |
|---|---|
| `bg_*.jpg` | 背景（曇りの日の4枚） |
| `doll_cutout.png` | 写真アプリの被写体切り抜き |
| `expected_*.jpg` | 試作の結果。移植したときの見比べ用 |

## 設定

`scenes/*.json`（背景ごと。座標は背景の幅・高さに対する 0〜1 の割合）

| 項目 | 意味 |
|---|---|
| `foot` | 切り抜きの下端を置く位置 `[x, y]`（x は切り抜きの左右の真ん中） |
| `height` | 切り抜きの高さ（背景の高さに対する割合） |
| `horizon` | 地平線の高さ。写真を見て目分量で決めた |
| `near_grass_min` | 手前に立つ枯れ草を色で見分け、ぼかしを抑え始める高さ（`kusa` だけ） |

`doll.json`（この切り抜き専用。座標は切り抜き画像の画素）

| 項目 | 意味 |
|---|---|
| `erase` | 消す範囲。残っていたスタンドの支柱 |
| `parts` | 白い服・足・髪のおおまかな範囲。色の基準や処理の切り替えに使う |
| `feet` | つま先・かかと・接地の範囲。接地影に使う |

どの座標も手で決めたもので、別のドール写真にはそのまま使えない。
