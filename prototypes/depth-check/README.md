# 背景の奥行き推定の検証

端末内の機械学習で背景写真の奥行きを推定し、距離に応じた背景ぼかし（0.25.0）の「くっきり残す」所（ドールのすぐ後ろの草や物）を、手で塗らずに決められるかを見る。本体のアプリには入れていない。

- モデル: Depth Anything V2 Small（Apache-2.0。Base / Large / Giant は CC-BY-NC-4.0 なので使わない）。ONNX は [onnx-community/depth-anything-v2-small](https://huggingface.co/onnx-community/depth-anything-v2-small)（Apache-2.0）の `onnx/model.onnx`（32ビット、99MB）と `onnx/model_fp16.onnx`（16ビット、50MB）
- モデルは `models/` に置く（`depth-anything-v2-small.onnx`・`depth-anything-v2-small-fp16.onnx`）。コミットしない（.gitignore 済み）
- 出力は相対の奥行き（視差に近い。大きいほど近い）。何 m かは分からない
- 写真はどこにも送らない

## 使い方

Python 3.13 と numpy・onnxruntime・Pillow が要る（`prototypes/ml-cutout/README.md` と同じ環境）。

```
.venv\Scripts\python depth.py 背景写真.jpg --foot 0.58 0.96 --horizon 0.32 --out 出力フォルダ
```

`--foot` はドールの足元、`--horizon` は地平線の高さ（どちらも写真の幅・高さに対する 0〜1）。並べた図には、足元と同じくらいの奥行きの所を緑、地面から立っている物（その高さの地面より 1.3 倍以上近い物）のうちドールの距離の 4 倍までの所を桃色で示す。

## 結果（2026年12月16日、試作 blend-check の背景4枚）

- **奥行きの形はよく出る**：`kusa` の穂の一本一本、塀・建物・木の輪郭が、背景からくっきり分かれる。PC の CPU で 1 枚約 1 秒（入力 518×686）
- **地面は、地平線からの高さに比例する**：歩道の写真で、足元の真上の列の視差は (高さ − 地平線) にほぼ比例した（`hodou1` で高さ 69% のとき 0.61、比例なら 0.58）。地平線と足元が分かれば、地面の距離に合わせて、地面以外の物の距離も出せる
- **立っている物が分かる**：`kusa` の手前の穂、`hodou2` の左の塀が「地面から立っている物」として出た。これが今は手で塗る「くっきり残す」所の候補になる
- **外れ**：`hodou1` の右の縁と `sakamichi` の左の歩道に、三角の誤りが出た（地面が平らでない所。坂や段差）。`kusa` の根元の密な草は、地面と区別がつかなかった（地面と同じ距離なので、ぼかしの上では困らない）
- **ブラウザでも動く**：アプリ内のブラウザ（Intel の内蔵 GPU）で、16ビット版の WebGPU が推論約 0.7 秒（初回 3.1 秒）、32ビット版の WebAssembly（1 スレッド）が約 7 秒。切り抜き（BiRefNet_lite）と違い、変形畳み込みがないのでメモリが足りる

## 次に見ること

- iPhone の Safari で、16ビット版が WebGPU で動くか、速さとメモリ
- 今の「くっきり残す」の手塗りと、立っている物の推定を、合成した絵で比べる
- iPhone のポートレートの奥行き（`prototypes/heic-depth/`）と比べる（屋外のポートレートの写真が要る）
