# OSM Garmin地図メーカー (cheerpj-mkgmap)

OpenStreetMap の `.osm.pbf` から Garmin 端末用の `gmapsupp.img` を、**ブラウザだけで**作成するウェブアプリです。
Java 製の [mkgmap](https://www.mkgmap.org.uk/) と splitter を [CheerpJ](https://cheerpj.com/) でブラウザ内実行するため、サーバ側の処理はなく、GitHub Pages などの静的ホスティングで公開できます。

## 機能

- `.osm.pbf`（Geofabrik の地方別データなど）を選択 → splitter でタイル分割 → mkgmap で `gmapsupp.img` を生成
- ルート探索・住所検索インデックス・海の生成などのオプション、文字コード（Unicode / Shift_JIS / Latin-1）の選択
- **TYP 簡易エディタ**
  - mkgmap 付属の `mapnik.txt` に日本語の表示名を付けたものが既定
  - ポリゴン / ライン / ポイントの色、表示名、線幅・縁の幅、ポリゴンの描画順を編集（プレビュー付き）
  - TYP テキスト（`.txt`）の読み込み・保存。編集内容はブラウザに自動保存
  - 生成時に TYP の FID / CodePage を地図設定に自動で合わせてコンパイル
- 任意で precompiled sea（`sea.zip`）/ `bounds.zip` を指定可能

## 構成

```
index.html            画面
css/app.css
js/app.js             画面の制御
js/runner.js          CheerpJ 上で splitter / mkgmap を実行するパイプライン
js/typ/typ-model.js   TYP テキストのパーサ / 編集 / 書き出し（元の行を保持する方式）
js/typ/typ-editor.js  TYP エディタ UI
js/typ/typ-render.js  プレビュー描画
js/typ/ja-names.js    日本語表示名の辞書
typ/mapnik.txt        既定 TYP（mkgmap 同梱、GPL）
tools/                mkgmap r4924 / splitter r654 の公式 jar（無改変）
tests/                ユニットテスト・E2E テスト・合成テストデータ
scripts/serve.mjs     Range リクエスト対応の開発用サーバ
scripts/update-tools.sh  jar の更新スクリプト
```

CheerpJ のファイルシステムは次のように使っています。

| マウント | 用途 |
| --- | --- |
| `/app/` | Web サーバ上の jar（読み取り専用） |
| `/str/` | JavaScript から渡す入力 pbf・TYP（メモリ上・読み取り専用） |
| `/files/` | 分割タイル・出力ファイル（IndexedDB、処理後に削除） |

## ローカルで動かす

CheerpJ は jar を HTTP Range リクエストで読むため、Range 対応のサーバが必要です（`python -m http.server` は不可）。

```bash
npm start
```

ブラウザで <http://localhost:8080/cheerpj-mkgmap/> を開きます。

## テスト

```bash
npm test
```

E2E テスト（Playwright と、CheerpJ の CDN へのインターネット接続が必要）:

```bash
npm start &
node tests/e2e.cjs
```

E2E テストは合成データ `tests/fixtures/synthetic.osm.pbf`（`tests/fixtures/gen-osm.py` で生成）から地図を生成し、TYP の編集内容が `gmapsupp.img` に反映されることを確認します。

## GitHub Pages で公開する

1. リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にします。
2. `main` ブランチに push すると `.github/workflows/pages.yml` が実行され、`https://<ユーザ名>.github.io/cheerpj-mkgmap/` に公開されます。

パスはページの URL から自動計算するため、リポジトリ名を変えても動作します。

## 性能・制約

- ブラウザ内の Java 実行は、ネイティブの Java よりおおむね 5〜10 倍遅くなります（起動時に数十秒の固定オーバーヘッドあり）。
  合成データ約 50 万ノードで、ネイティブ約 6 秒に対しブラウザ約 1 分でした。
- 地方単位（数十〜数百 MB）の利用を想定しています。日本全体（約 2 GB）はメモリ不足や長時間化の可能性が高く、実験的な扱いです。
- 処理中はタブを閉じないでください。バックグラウンドのタブでは処理が遅くなることがあります。

## ライセンス

- 本リポジトリのコード: GPL-3.0-or-later（同梱の mkgmap / splitter に合わせています）
- mkgmap / splitter: GPL（`tools/` 内のライセンスファイルを参照）。ソースは <https://www.mkgmap.org.uk/> から入手できます。
- `typ/mapnik.txt`: mkgmap 同梱ファイル（GPL）
- CheerpJ: Leaning Technologies の製品です。CDN から読み込んで使用しており、[CheerpJ のライセンス条件](https://cheerpj.com/licensing/)に従います（個人利用・非商用の OSS は無償）。
- 地図データ: © OpenStreetMap contributors（ODbL）。生成した地図を配布する場合は帰属表示が必要です。
