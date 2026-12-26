# 微生物のクリスマス

顕微鏡の小さな世界で、クリスマス姿の微生物5種が動くブラウザプロダクト。LTデモ用。

## LTでの使い方（PC）
- `standalone.html` をブラウザで開くだけ。素材埋め込み済み、ネット不要、1ファイルで完結
- 全画面推奨（F11）。クリック/タップで微生物が跳ねて名前と一言が出る
- スライド: Google Slides「LT」7枚（微生物のクリスマス）

## 登場する微生物
| 種 | 配役 | 動き |
|---|---|---|
| ミジンコ | サンタのソリ | ソリ組で連動（pull） |
| カイアシ類 | トナカイ | ソリ組で連動（pull） |
| ボルボックス | オーナメント | ゆっくり回転 |
| ユーグレナ | ツリー | 揺れ（sway） |
| 珪藻 | 雪の結晶 | 回転 |

素材はCodex生成スプライトを採用（GPT/Claude/WEB版も比較した）。背景は顕微鏡風の淡黄緑＋微細粒。

## 実装
- 単一 `index.html`、外部依存なし。`assets-v3/` のPNGを相対参照（`standalone.html` はbase64埋め込み版）
- 5層分離: data（種・motion数値）→ sim（時刻→位置の純粋関数）→ render（DOM/canvas書き込みのみ）→ input → main
- 動きは data の motion プロファイル（kind/amp/period/phase/group）で数値調整可能
- 粒子はcanvas、30fps間引き、上限160。生物はtransformのみ。prefers-reduced-motionで静止
- テスト: `node --test tests/*.test.js`（46件）
