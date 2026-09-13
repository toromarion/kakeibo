# 家計簿アプリ — Codex引き継ぎ

## 2026-09-14 追記: 分類軸を2つに変更

- 当面使用する分類軸を「費目」「場所」の2つとし、「用途」「支払方法」「対象者」をアプリから削除した。
- stateの `schemaVersion` とCSVの `schema_version` を2へ更新した。既存の5軸データとCSV v1は、先頭2軸とその分類・参照を残して自動移行する。
- 支出、定期支出、集計、分類設定、レシート入力、CSV書出しは2軸で動作する。
- 以下の本文にある5軸・5要素配列・CSV v1の記述は、2026-09-12時点の状態を示す。

## 2026-09-13 追記: レシート消費税按分の変更

- 税抜レシート入力は、税率別の税額を手入力する方式から、税抜明細・税区分・税込合計金額を入力する方式へ変更した。
- 税区分の初期値は8％。税込合計と税抜合計の差を、まず税率グループへ理論税額比で、次に同率の明細へ税抜金額比で整数配分する。
- 登録前に各明細の税込金額と配分税額を表示し、保存する明細合計が入力した税込合計と一致することを表示する。
- `allocateIntegers` の同率時は数値キーを数値順で比較するよう修正し、明細の入力順を守る。
- Service Workerのキャッシュ名を `kakeibo-v2` に更新した。
- 以下の本文は2026-09-12時点の記録であり、税額手入力方式、同率端数問題、税込レシートの入力保持に関する記述はこの追記より前の状態を示す。

確認日: 2026-09-12。対象コード: `eef4230dd6543d1b3cec7da3b22354c1dad4f3c2`。
この引き継ぎではアプリコードを変更せず、文書と再実行可能な計算スモークテストを追加した。
最初に本書を読み、合意した要件は `SPEC.md` を参照する。SPECは要求仕様であり、全項目の実装完了を意味しない。

## 1. 現在地・再開の方法

- 現在の実体は **HTML/CSS/素のJavaScriptによる静的PWA**。Swift/SwiftUI、Xcodeプロジェクト、ネイティブiOSアプリは存在しない。
- 作業ディレクトリ: `/workspace/sites/kakeibo-simple`。他環境では展開・clone先がリポジトリルートになる。
- 公開URL: https://toshis-kakeibo.cwzwjm9w6q.chatgpt.site
- Sites ID: `appgprj_6a9ff129706c8191a3c4e247f8c8e418`。既存IDを再利用し、引き継ぎのために別Siteを作成しない。
- 2026-09-12のSites確認では公開版はv1。初回公開ソースは上記コミット。本書追加のための再公開はしない。
- Gitブランチは `main`。作業開始時、追跡・未追跡の変更はなかった。引き継ぎ文書等は追加コミットで保存する。
- 保存先はSites管理GitでありGitHubではない。通常のGitHub連携から自動で見えるとは限らない。別のCodex環境では、提供するソースZIPを展開するか、Sitesの正規の認証フローでソースを取得する。
- ソースZIPはアプリ一式・本書・SPEC・テストを含むが `.git` の履歴や利用者の取引データは含まない。
- この作業でネイティブ化・クラウド同期などの構成変更は実施していない。他の会話で方針変更が合意されている場合は、次の担当が具体的な変更指示を確認して適用する。現状をネイティブ完成品として扱わない。

### 開発・検証

依存パッケージ、package.json、npmビルド、フレームワーク、バンドラはない。`dist/` は生成物ではなく**手書きソースそのもの**で、削除・再生成してはいけない。

```sh
node --check dist/app.js
node --check dist/db.js
node --check dist/finance.js
node --check dist/csvzip.js
node --check dist/sw.js
node tests/core-smoke.mjs
```

確認環境はNode 24。ES modulesの構文検出と、Blob等の組み込みAPIを使う。外部通信・パッケージインストール不要。
通常のローカル開発環境では `python3 -m http.server 8000 --directory dist` などで静的配信する。file://では起動しない。localhost上の閲覧と、iPhoneからHTTPでLAN接続する場合のService Worker利用条件は同一ではない。
Work内のSitesプレビュー・公開操作をする場合は、その環境の最新Sitesスキルに従う。一般的なローカル起動コマンドをWorkのプレビュー制約を回避するために使わない。

## 2. 合意された仕様

- 自分専用、iPhone１台、日本語・円。起動直後に入力画面、オフライン入力・保存・閲覧を希望。
- 支出: 日付、税込金額、独立した分類軸５つ、メモ。各軸は大・中・小の最大３階層。軸名・分類名を自由に変更し、途中までの指定・未指定も許可。未指定は集計から落とさない。
- 単件が基本。レシート入力では共通の日付・場所等と、費目別明細を一括入力。税率８％・10％を分けて税額を按分し、実際の総支払額に一致させる。
- **レシートのまとまりは登録時だけ**。保存後は独立した税込支出。レシートIDや元税額・計算過程の保持、復元は不要。
- 固定費の支払額と期間配分した経費を区別。月均等、月途中は日割り。対象期間は任意の日付、両端を含む。日単位にも配分可能。
- 定期支出の自動登録は期間配分と別機能。月末補正、未起動分の補完、重複防止。金額変更の適用日・履歴も要求されているが現状未実装。
- カレンダーは支払日の支出だけ。収入を相殺しない。日付から全支出へ移動。
- 集計: 月内訳を中心に月スワイプ、年・任意期間、分類軸と階層による絞り込み。複数軸はAND条件。
- 収入は単純な独立１階層分類で入力。月次一覧・合計を確認。
- 自動バックアップ不要。手動のCSV一式ZIPで、その時点の記録と設定を完全復元できることが要求。
- OCR/写真、残高管理、銀行連携、時系列推移グラフ、前月前年比較、税務申告は対象外。

## 3. アーキテクチャ

| ファイル | 責務 |
| --- | --- |
| `dist/index.html` | 入力・カレンダー・集計・記録・設定の全画面、編集dialog。SPA形式で表示切替 |
| `dist/styles.css` | モバイル中心のレイアウト、固定下部ナビ、濃紺・オレンジのライトテーマ |
| `dist/app.js` | 起動、全UI、グローバルstate/ui、入力処理、定期登録、集計、CSV変換・復元検証 |
| `dist/finance.js` | 日付関数、整数配分、税率別按分、月/日配分、期間内金額計算 |
| `dist/db.js` | IndexedDBの読み書き、初期分類、ID生成 |
| `dist/csvzip.js` | 独自CSVシリアライズ、無圧縮ZIP生成/読取、ダウンロード |
| `dist/sw.js` | アプリ資産の事前キャッシュとcache-first読取 |
| `dist/manifest.webmanifest`, `dist/icon-*.png` | ホーム画面追加の設定とアイコン |
| `.openai/hosting.json` | Sites IDと静的公開ディレクトリ `dist`。D1/R2なし |
| `tests/core-smoke.mjs` | UIに依存しない計算・CSV/ZIPのスモーク検証 |

起動順は `await loadState()` → `now/ui` 初期化 → `init()` → `processRecurring()` → `renderEntry()` → `bindEvents()` → 入力画面表示 → Service Worker登録。
UIはDOMをinnerHTMLで再生成する。Reactやルータ、状態管理ライブラリはない。
データは端末ブラウザのIndexedDBのみ。HTTP API、サーバーDB、ログインを行うアプリコードはない。Sites側の非公開アクセス制御と、端末内データ保存は別の仕組み。

## 4. データモデル

IndexedDB名 `toshikakeibo`、DB version 1、store `state`、key `current` にstate全体を保存する。stateの `schemaVersion` も1。UIの一時状態は保存しない。

| コレクション | 主なフィールド・関係 |
| --- | --- |
| `axes` | `id, name, expenseRole`。配列５要素。初期名は費目/場所/用途/支払方法/対象者で変更可能 |
| `categories` | `id, axisId, parentId|null, level:1..3, name, active`。IDで木構造を保持 |
| `expenses` | `id, date, amount, categories:[ID|null ×5], memo, allocationStart|null, allocationEnd|null, sourceRuleId|null, sourceOccurrence|null, createdAt` |
| `incomeCategories` | `id, name, active` |
| `incomes` | `id, date, amount, categoryId|null, memo, createdAt` |
| `recurringRules` | `id, name, amount, cadence:weekly/monthly/yearly, interval, dayOfMonth, monthOfYear, startDate, endDate|null, categories:[×5], memo, active` |
| `recurringLogs` | `ruleId, occurrenceDate, expenseId|null, status:generated/deleted` |
| `settings` | `receiptAxisId`。どの分類軸をレシート明細で選ぶか指定 |

金額は正の整数円。日付は `YYYY-MM-DD`、createdAtはISO時刻。負の金額・返金の専用モデルはない。
重要: `expenses.categories[i]` と `recurringRules.categories[i]` は `axes[i]` に対応する**位置依存**。軸の並べ替えや削除を導入する際、レコードとCSVを同時移行しなければ分類が入れ替わる。
分類削除は実際には `active=false` の非表示。既存参照と集計は残す。分類名変更は過去記録の表示にも反映される（名称の時点スナップショットなし）。
定期登録由来の支出削除時はログを `deleted, expenseId=null` にして、再生成を防ぐ。

### 配分方式

税額: 同税率内の税抜金額で比例配分。小数部切捨て後、余りの円を小数部分が大きい順に加算。異なる税率には混ぜない。現状はJavaScript Numberによる浮動小数点比率計算であり、厳密な有理数演算ではない。
月配分: 各月の重み＝対象日数/その月の暦日数。総額を重み比で配分し、月ごとの整数額を求める。その後、その月の対象日に同様に配分。
例: 12,000円・2026-09-15〜2027-09-14 → 最初の９月533円、途中11か月各1,000円、最後の９月467円。
現在は配分表そのものを保存せず、金額と全対象期間から毎回再計算して集計期間分を抽出する。式や端数規則変更は既存記録の過去集計を変えるため、計算バージョンや移行設計が必要。

### CSV/ZIP形式

`exportRows()` / `importData()` が対応を定義する。UTF-8 BOM、CSV行区切りCRLF。ZIPはmethod 0（無圧縮）。

- `manifest.csv`: format=`toshikakeibo`, schema_version=1, exported_at
- `axes.csv`: id, position, name, receipt_axis
- `categories.csv`: id, axis_id, parent_id, level, name, active
- `expenses.csv`: id, date, amount, memo, axis1_id/axis1_name〜axis5_id/axis5_name, allocation_start/end, source_rule_id, source_occurrence, created_at
- `income_categories.csv`: id, name, active
- `incomes.csv`: id, date, amount, category_id, category_name, memo, created_at
- `recurring_rules.csv`: 定期ルール各フィールドとaxis1_id〜axis5_id
- `recurring_logs.csv`: rule_id, occurrence_date, expense_id, status
- `README.csv`: 補足説明。復元時の必須ファイルには含まない

軸別の名称は `親 › 子` を１列に連結しており、各階層名の独立列はまだない。階層構造はcategories.csvで復元する。
復元は全体置換。検証→confirm→saveState→state差替→未処理定期分補完。補完は書き出し日より後の分を追加するため、復元後の件数が元より増えること自体は仕様上あり得る。

## 5. 実装状態

| 機能 | コード上の状態と制限 |
| --- | --- |
| 支出・収入CRUD | あり。保存失敗や編集キャンセルの問題は後述 |
| ５分類軸・３階層 | 追加/変更/非表示あり。選択はフルパスのselect。移動・並び順設定なし |
| レシート税抜入力 | 手入力税額按分あり。税額の自動試算・各明細の税込プレビューなし |
| 税込レシート入力 | 分岐あり。ただし隠れたrequired欄による送信阻害候補あり |
| 固定費配分 | 月/日関数あり。日別表の専用画面はなく、任意期間を１日にすれば金額確認可能 |
| 定期支出 | 月/週/年/間隔・月末補正・ログによる補完あり。適用日付き変更履歴なし |
| カレンダー | 月・日付詳細・編集あり。収入なし |
| 集計 | 月/年/任意期間、支払/経費、階層、軸間AND、横棒、月年スワイプあり |
| 収入集計 | 月の記録一覧と合計。年次/任意期間の収入集計なし |
| オフライン | Service Worker・IndexedDBコードあり。iPhoneでの初回キャッシュ完了/再起動は未検証 |
| CSV完全復元 | 書出/読込経路あり。完全な状態の往復テストと失敗時の保護は不十分 |

前回の回答の「実装済み」は実装コードの存在を指していた。全要件達成・iPhoneでの動作保証・金融データ保存の耐障害性検証済みという意味で引き継がない。

## 6. 既知の問題と優先順位

以下のUI項目はソース静的確認に基づく。ブラウザ/iPhoneで再現操作は未実施。計算の同率順序は今回Nodeで確認した。

### P0: データ保存・入力・復元を先に確認

1. **定期ルール保存が壊れる候補**: submitイベントを `#screen-settings` で委譲して `submitRule(e)` を呼ぶが、内部は `event.currentTarget.dataset.ruleId` を読む。currentTargetはformでなくsection。編集が新規ルール化され、重複生成につながる恐れ。`event.target`/closest(form)などで対象を特定して検証する。
2. **取消ボタンでも保存処理**: dialogの「×」はtype省略のsubmitでvalue=cancel。`saveDialogRecord` はsubmitterを判定せず保存する。変更して×を押す操作を再現し、取消時に変更が保存されないよう修正する。
3. **税込レシートのrequired欄**: `receipt-total` はrequiredのまま、税込モードで親パネルをdisplay:noneにする。空欄だとブラウザのフォーム検証によりsubmitハンドラまで到達できない可能性が高い。disabled/requiredの切替が必要。
4. **保存失敗後のstate不整合**: ハンドラはstateを直接書き換えてからIndexedDB保存する。失敗時のロールバック/エラー表示/ボタンロックがない。DBの単一write transactionは原子的だが、UI状態や連打による重複までは守れない。複数タブの全体上書きも競合する。
5. **起動エラーの捕捉漏れ**: モジュール先頭の `await loadState()` は末尾 `init().catch(...)` の外。IndexedDB読込失敗時に正常な案内へ到達しない。
6. **復元検証不足**: ルールの開始/終了/interval/day/month、ルールの分類参照、軸と分類の対応、income/rule/log IDの重複等が十分検証されない。空欄の数値変換や不正な期間・巨大件数も考慮が必要。インポート文字列の一部は属性へ直接埋め込むので、ID・日付・名称全体の検証/エスケープを見直す。
7. **復元の失敗表示と実際の置換が食い違う**: saveState(next)成功後の定期補完や描画が失敗しても「復元できません」を表示するが、元データには戻らない。事前検証・保存後補完・描画エラーを区別する。
8. **ZIP破損検出が弱い**: readZipはCRCや中央ディレクトリを検証せず、重複名を上書きする。自身が書き出した無圧縮ZIPだけを想定。一般の圧縮ZIP/データディスクリプタは拒否する。復元用ファイルの破損・改変検知を強化する。

### P1: 要件差・一貫性

9. **定期金額変更の適用日/履歴なし**: submitRuleのObject.assignはルールを上書き。既存支出は変更しないが、未生成の過去分にも新額が適用され得る。停止期間を記録せず、再開時に停止期間分も生成する。編集時active=trueにする点も確認。
10. **日付更新なし**: `now` はモジュール読込時の定数。起動したまま日付が変わっても入力日や定期補完が更新されず、foreground復帰時の補完もない。
11. **同率端数の順序違い**: allocateIntegersはtieをStringとして比較する。数値キー `[2,3,10]` の同率配分で10が2より先になる。入力順を守るには数値順のタイブレークが必要。Number精度上限も未検証。
12. **税込明細の入力消失候補**: grossモードのupdateReceiptCheckはsyncReceiptLinesFromDOM前にreturn。入力後に他モード/画面から戻ると古いui.receiptLinesで再描画する場合がある。下書きは永続化しない。設定操作のrenderEntryで単件分類も初期化される。
13. **未分類だけの絞り込み不可**: filter selectの空文字は「すべて」で、未分類専用条件なし。非表示分類は既存集計に残るが、新規フィルタ候補から消える。
14. **内訳の区別不足**: 同名の中/小分類を別IDとして集計するが表示はnameのみ。未指定バケットは親を区別せず１つにまとめる。フルパスや親情報を表示する改善が必要。
15. **集計の「今月に戻る」未接続**: summary-period-titleボタンにイベントなし。任意期間エラー時に前の合計が残る。復元後にui.summaryAxis/ui.summaryFiltersを更新せず、旧IDの条件が残り得る。
16. **Service Worker更新/診断不足**: cache名が固定 `kakeibo-v1`、cache-first。JS/CSSだけ更新しても古い資産が残り得る。登録失敗を握りつぶす。fetch fallbackは資産リクエストにもHTMLを返す。ネットレス起動を「準備完了」として確認する表示なし。
17. **キャッシュ範囲が広い**: activationで本アプリ以外の名前のキャッシュも全削除。fetchで同一origin/対象資産/成功応答の制限がない。更新時に対象を限定する。
18. **公開認証とPWAの実機確認なし**: 非公開Sitesで初回認証後に必要な全資産がキャッシュされるか、standalone Safariの保存領域、オフライン再起動を未確認。ソースにSWがあることだけで保証しない。
19. **長期運用の性能/移行未整備**: 全件state読み書き、全支出を走査して全期間の日割りを毎回計算。大きな入力で遅延し得る。DB/CSVのバージョン移行は未実装。
20. **CSV検証範囲**: 基本的な引用符・改行は動くが、最後の列の値の末尾CRはparseCSVで削られる場合がある。数式として解釈される文字列への表計算ソフト向け対策もない。完全可逆と閲覧用の安全性を両立する設計が必要。

## 7. 今後壊してはいけない前提

1. ５軸と各軸の階層は別概念。未指定を除外しない。軸横断で同じ支出を二重加算しない。
2. 分類IDの参照、５要素配列の位置対応を守る。名称変更だけで過去記録の関係を切らない。
3. 支払額と配分経費を分離。カレンダーは支払日・支出のみ。年間費用を月額と支払額の両方で加算しない。
4. 月/日/任意期間で同じ配分結果を使い、元の総額と必ず一致。８％と10％の税額も混ぜない。
5. 保存後のレシートグループを必須データにしない。単件支出は独立して編集/復元できる。
6. 自動登録済み/削除済みの発生回ログを保護。復元や再起動で消した支出が復活しない。
7. 既存CSV v1・IndexedDBデータを無言で破棄しない。スキーマ変更には移行と往復テストを伴わせる。
8. 同一originのIndexedDBが現状の正本。URL変更・ネイティブ化・別端末への展開はコードだけではデータ移行にならない。利用者の実データZIPを必要に応じて移す。実データをGitに入れない。
9. 現状の利用者は自分専用・オフライン利用を希望。新しい同期/サーバー/認証/有料サービスへの変更を既存実装と取り違えない。
10. `.openai/hosting.json` のIDを維持。アクセス範囲を勝手に公開化しない。認証トークンをソース/文書/remote URLへ保存しない。

## 8. 検証結果と次の担当への順序

今回: JavaScript構文確認と `node tests/core-smoke.mjs` を実行。税率別総額、月途中の合計、うるう日、１日配分、支払/経費差、日本語/引用符/改行のCSV→ZIP→CSVの値往復を確認した。同率数値キーの順序不具合はprobeで確認。
未実施: ブラウザクリック/E2E、iPhone実機、実データ、完全stateの復元、IndexedDB障害、複数タブ、キャッシュ更新・オフライン再起動。UIの問題は未再現の静的指摘として扱う。

推奨順序:

1. ソース保存状態を確認し、本書P0の再現ケースを少数のE2Eで固める。まず定期ルール編集、取消、税込登録、保存/復元失敗。
2. app.jsから定期ルール/復元モデルを分離し、適用日付き変更履歴と検証を実装。既存v1データ移行を用意する。
3. 同率端数、未分類フィルタ、日付跨ぎ、スワイプ/入力保持を修正する。
4. iPhoneで新規・更新・オフライン・再起動・ZIP書出/復元を確認する。
5. 別途ネイティブ化などの新方針がある場合は、既存モデル・実データ移行・端数計算を維持して進める。

このターンは引き継ぎ資料作成と保存の依頼。上記の不具合修正や再公開は実施していない。
