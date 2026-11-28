# CLAUDE.md

## 守ること（利用者との約束）

- 見た目、機能、画面、バックアップの書き出し・読み込み形式は一切変えない。
- 保存領域の名前は、GitHub Pages へ移したとき（2026年11月）に `kakeibo/` で始まる名前へ変えた。**今後は変えない**（変えると、利用者の端末にあるデータが見えなくなる）。
- 応答は日本語で書き、専門用語には短い補足をつける。

## アプリの概要

「わたしの家計簿」は、iPhone 1台で自分だけが使う家計簿の PWA（ホーム画面に追加できるWebアプリ）。オフラインで動く。サーバー、ログイン、外部APIは無い。

- 画面：入力（支出／レシート／収入）、カレンダー、集計、記録、設定。下のメニューで切り替える。
- 分類：「費目」と「場所」の2つの分類軸。それぞれ大・中・小の3階層まで。
- レシート入力：8％・10％混在の消費税を明細へ按分し、税込合計と一致させてから個別の支出として保存する。
- 期間配分：固定費を対象期間の各月・各日に配分して集計できる。定期支出の自動登録もある。
- データ：ブラウザの IndexedDB（ブラウザ内のデータベース）に保存する。端末やURLを替えるときは、設定の「データの書き出し・復元」で CSV 入り ZIP を書き出して読み込む。
- 公開：https://toromarion.github.io/kakeibo/（GitHub Pages）。main に取り込むと `.github/workflows/deploy-pages.yml` がテストのあと `dist/` を公開する。
- 以前は ChatGPT Sites で公開していた。経緯と仕様の詳細は `HANDOFF.md`（引き継ぎメモ、先頭ほど新しい）と `SPEC.md`（要求仕様）を読む。

## 構成

ビルド（変換作業）も依存パッケージも無い。**`dist/` は手書きのソースそのもの**で、削除・再生成しない。

- `dist/index.html`：全画面と編集ダイアログ
- `dist/styles.css`：見た目
- `dist/app.js`：起動、全画面の描画と操作、定期登録、集計、バックアップの変換と復元時の検証
- `dist/finance.js`：日付、整数の按分、消費税の按分、月・日への配分
- `dist/db.js`：IndexedDB の読み書き、初期分類、古いデータの移行
- `dist/csvzip.js`：CSV と無圧縮 ZIP の作成・読み込み
- `dist/sw.js`：Service Worker（オフラインで動かすため、アプリのファイルを端末に保存する仕組み）
- `dist/manifest.webmanifest`、`dist/icon-*.png`：ホーム画面に追加するときの設定とアイコン
- `tests/`：Node だけで動くテスト
- `backups/`：デザイン刷新前のソース。利用者の指示があるまで消さない

バックアップ ZIP の中身（ファイル名、列名、列順、`manifest.csv` の `format=toshikakeibo`、BOM、改行）はすべて形式の一部なので変えない。

## 同じオリジンの他アプリと共存するためのルール

`toromarion.github.io` には practice-app などの他のアプリも置く。オリジン（ブラウザが保存領域を分ける単位）を共有するので、次を守る。

| 種類 | 名前 |
|---|---|
| IndexedDB | `kakeibo/data`（store `state`、キー `current`） |
| Cache Storage（Service Worker のキャッシュ） | `kakeibo/sw-v<番号>`（今は `kakeibo/sw-v15`） |
| localStorage / sessionStorage | 未使用。使うならキーは `kakeibo/` で始める |

- Service Worker は `dist/` 内の相対パス `./sw.js` で、scope（担当範囲）`./`（＝ `/kakeibo/`）に登録する。サイトの一番上（`/`）には登録しない。
- Service Worker が消してよいのは、`kakeibo/sw-` で始まる自分のキャッシュだけ。`caches.keys()` を全部消すような処理や、全キャッシュから探す `caches.match()` は書かない。
- Service Worker の fetch 処理は、同じオリジンで `/kakeibo/` より下の URL だけを扱う。
- `/` で始まる絶対パスを書かない。すべて `./` で始まる相対パスにする。
- `dist/` のファイルを変えたら、`dist/sw.js` のキャッシュ番号を1つ進める（進めないと、利用者の端末に古いファイルが残る）。

## コマンド

```sh
for f in dist/*.js; do node --check "$f"; done   # 構文チェック
node tests/core-smoke.mjs        # 計算、CSV/ZIP の往復
node tests/category-search.mjs   # 分類の検索
node tests/storage-names.mjs     # 保存領域の名前と Service Worker の範囲
python3 -m http.server 8000      # リポジトリの一番上で実行し、http://localhost:8000/dist/ で確認
```

`file://` では動かない。確認は必ず http で配信して行う。

## 変更するときの注意

- 変更後は上のテストをすべて実行する。見た目に関わる変更では、変更前後のスクリーンショットを比べる。
- 保存データの形（`schemaVersion`）を変えるときは、古いデータとバックアップの移行を用意し、往復テストを行う。
- 利用者の実データや ZIP をリポジトリに入れない。このリポジトリは公開されている。
