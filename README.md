# Shoot Call Trainer

DCS F/A-18C の **SAページ** と **RDR ATTKページ** を模した画面で、TAC C2 の PICTURE / TARGET 指示を聞き、目標を特定して **AFTTP 3-2.8 準拠の FOX 3 ショットコール**を組み立てる練習用 Web アプリです。

ビルド不要の静的ページです。ミサイルの射程・飛翔・被弾判定はシミュレートしません。通信と画面の読み方に集中するトレーナーです。

画面は Hallmark の Darkroom をベースにしたアプリ画面です。暖かいプリントブラック、ヘアライン、Sofia Sans Extra Condensed と Barlow、製品そのものである緑の計器表示を主役にしています。ユーザーの指示により、グロー、スキャンライン、グラデーション、影、ブラー、アニメーションは使用していません。

## 特徴

- SAページ / RDR ATTKページを Canvas で再現
- RDR ATTK左上に **L&S目標のB/E** と **TDCカーソルのB/E** を表示
- 自機の位置・機首方位・ブルズアイ・2〜4個の HOSTILE グループをランダム生成
- TAC C2「GAMBLER」の PICTURE と TARGET 指示を **TTS + 文字**で送信（C2/別フライトとイントラで声を分離）
- TAC NET/別フライトは**左**、イントラは**右**のクリック音。TAC NETのHORNETはFlight voice、C2/別フライトはC2 voice（音声自体は中央）
- フライトリーード「-1/-3」の PICTURE 要求と、別グループへの TARGETED を交信
- 1グループの複数contactsを、SAページ / RDR ATTKページに個別ターゲットとして表示
- L&Sはcontact単位。選択したcontactのB/Eで模範解答を生成
- RDR ATTKの **EXP**（L&S中心10 nm拡大）でcontactsを分離し、L&Sを切り替え可能
- 1/3の確率でSORTシナリオ。両エレメントがグループ内を東西に分担し、SORTEDを交信
- 関係のない別フライト（VIPER 2-1 など）の独立した交信も追加（設定でON/OFF）
- PICTURE は GAMBLER のブロードキャスト、TARGET はプレイヤー（-2/-4）宛ての指示
- SAページで TDC を合わせ、右下 TUC の **BE（ブルズアイ基準）**と高度を読む
- **答えボタンで**投射時の模範解答を表示／非表示
- ボタン下の「読み方と結合形（答えを含む）」は答えを隠した後も開ける
- 答え表示時に **C2 target** と **L&S target（SORT側）** の一致をチェック
- TDC を合わせたグループと C2 の TARGET グループの一致判定
- EASY / HARD の C2 PICTURE 情報量切替（画面表記は Easy / Hard）
- **シナリオ生成後に TAC C2 コールを自動検証**し、不整合があれば再生成
- 模範解答の表示時にも、選択グループのコールを再検証

## 起動

ローカルで確認する場合（Node.js 18+、追加依存なし）：

```sh
node scripts/serve.mjs
```

`http://127.0.0.1:8765/` を開きます。ポートを変える場合：

```sh
node scripts/serve.mjs 9000
# または
PORT=9000 node scripts/serve.mjs
```

アプリ本体は HTML / CSS / JavaScript のみで、Python やサーバーサイド処理は不要です。ビルド工程もありません。

Cloudflare Workers への配信は下記「デプロイ」を参照してください。

## デプロイ

Cloudflare Workers の静的アセットとして `shoot-call-trainer.usbharu.dev` に配信します。

### Workers Builds（本番）

GitHub リポジトリ [usbharu/dcs-shootcall-training](https://github.com/usbharu/dcs-shootcall-training) の `main` ブランチに push すると、Workers Builds が以下を実行します。

- Build command: `pnpm run build`（`dist/` を生成）
- Deploy command: `pnpm exec cf deploy ./dist`
- Root directory: `/`
- 公開先: https://shoot-call-trainer.usbharu.dev/

初回のみ Cloudflare ダッシュボードで GitHub 連携を承認してください（Worker `shoot-call-trainer` → Settings → Builds → Connect）。承認後は push で自動デプロイされます。

### 手動デプロイ

```sh
pnpm install
pnpm exec cf auth login   # 初回のみ
pnpm run deploy
```

`pnpm run deploy` は `scripts/prepare-deploy.mjs` で公開用の `dist/` を作り、`cf deploy ./dist` を実行します。`cloudflare.config.ts` に Worker 名とカスタムドメインを定義しています。

- Worker: `shoot-call-trainer`
- アセットのみ（Worker スクリプトなし）
- `dist/` と `.cloudflare/` は生成物のため Git 管理外

## 使い方

1. **Start** を押す（TTS のユーザー操作解錠を兼ねます）
2. C2 の PICTURE、フライトリーードの PICTURE 要求、TARGET 指示を確認する（SORT時はSORT指示も）
3. SAページで HAFU をクリック／タップ、または矢印キーで選択する（矢印はcontact単位で距離順、左/上=前、右/下=次）
4. 右下 TUC の **BE** と高度、または RDR ATTK 左上の **L&S BE** を読む（**BRA は自機基準なので混同しない**）
5. SORT時は RDR ATTK の **EXP**（`E`）でL&Sを拡大し、担当側を確認する
6. 「答えを表示」ボタンを押す（Space でも可。もう一度押すと隠れます）
7. SORT時は `SORTED <SIDE>, <GROUP>`、続いて `FOX 3 ...` を発音する
8. **次のシナリオ**（`N`）で新しいグループ群を生成する

C2 コールは「C2 再送」でいつでも聞き直せます。

TAC NET/別フライトは左、イントラ（HORNET）は右のクリック音で示します。TAC NETではC2/別フライトがC2 voice、HORNETがFlight voice、イントラはFlight voiceです（Web Speech APIの音声自体は中央）。

PICTURE は TAC C2 のブロードキャスト（`GAMBLER, ...`）、TARGET は指示対象のコールサイン（`HORNET 1-2, TARGET ...`）で送られます。プレイヤーは **-2 か -4** の僚機、フライトリーードは **-1 か -3** です。フライトリーードの TARGETED はプレイヤーとは別のグループを指すため、自分の TARGET と混同しないでください。

## 交信フォーマット（AFTTP）

- **PICTURE**: TAC C2 からの情報通報。話者であるコントローラのコールサインで始まります（`GAMBLER, FOUR GROUP BOX, ...`）。AFTTP Ch.II §3c の informative transmission と、Ch.III §9 の PICTURE 例に準拠。
- **PICTURE request**: フライトリーードからコントローラへの質問形式（`GAMBLER, HORNET 1-1, PICTURE.`）。AFTTP Ch.II §3b の interrogative transmission に準拠。
- **TARGET**: 指示対象の機体コールサインで始まる directive（`HORNET 1-2, TARGET ...`）。AFTTP Ch.II §3a に準拠。
- **TARGETED**: 情報通報。話者自身のコールサインで始まります（`HORNET 1-1, TARGETED NORTHEAST LEAD GROUP.`）。AFTTP Ch.V §5a-b に準拠。
- **SORT / SORTED**: グループ内の担当を割り当てる directive と、その完了を通報する informative call。SORT時は両エレメントが東西を分担します（`HORNET 1-4, SORT EASTERN, LEAD GROUP.` → `HORNET 1-4, SORTED EASTERN, LEAD GROUP.`）。
- **別フライト**: PICTURE のグループに触れない独立した informative call（`VIPER 2-1, FLIGHT, PUSHING EAST, TWENTY-FIVE THOUSAND.`）。

無線は **リーードのPICTURE要求 → C2 PICTURE → リーードのTARGETED → 別フライト → C2 TARGET** の順です。SORT時はさらに **他エレメントSORT → 他エレメントSORTED → プレイヤーSORT** が続きます。

SORT時の模範解答は **`SORTED <SIDE>, <GROUP>.` と plain FOX 3 の2コール**です。スタンドアロンのFOX 3（Ch.V §8b）はSORTEDを含みません。Ch.V §5dの `TARGETED, FOX 3 SORTED …` は結合形の任意例として読み物に表示します。

フライトリーードは、プレイヤーの C2 TARGET とは**別のグループ**に TARGETED を送ります。同じグループを指すと自分のターゲットと混同するため、意図的に分けています。別フライトの交信も、プレイヤーのグループやターゲットには一切触れません。

## TARGET と FOX 3 の関係

AFTTP 3-2.8 では、C2 の TARGET 指示への応答と、兵器投射時の FOX 3 コールは別です。

```text
C2:          HORNET 1-2, TARGET NORTH GROUP.                 （Ch.II §3a）
HORNET 1-2:  HORNET 1-2, TARGETED NORTH GROUP.               （Ch.V §5a-b）
HORNET 1-2:  HORNET 1-2, FOX 3 NORTH GROUP BULLSEYE 2-7-0/15,
             TWENTY-FIVE THOUSAND, HOSTILE.                    （Ch.V §8b）
```

AFTTP Ch.V §5d により、ターゲティングと投射コールは結合できます。

```text
HORNET 1-2, TARGETED, FOX 3 NORTH GROUP BULLSEYE 2-7-0/15,
TWENTY-FIVE THOUSAND, HOSTILE.
```

SORT時は、SORTEDを先に送り、FOX 3は単独のままにします。

```text
HORNET 1-2, SORTED EASTERN, NORTH GROUP.
HORNET 1-2, FOX 3 NORTH GROUP BULLSEYE 2-7-0/15,
TWENTY-FIVE THOUSAND, HOSTILE.
```

`TARGETED, FOX 3 SORTED EASTERN, ...` はCh.V §5dの結合形で、読み物の任意例として表示します。

本トレーナーの模範解答は **投射時の単独 FOX 3 ショットコール**です。SORT時はその前に `SORTED <SIDE>, <GROUP>.` を送ります。`TARGETED` を付ける場合は、ボタン下の「読み方と結合形（答えを含む）」を参照してください。

`SHOOT` は、別のグループを目標にしているときにミサイル投射対象を指示する fighter のコール（Ch.V §6）であり、C2 の TARGET 指示への返答ではありません。本トレーナーでは使用しません。

## TAC C2 コールの検証

ユーザーの指示に基づき、**シナリオ作成後にも** C2 通信を検証します。

- `createScenario()` がシナリオ生成後に `validateC2Communications()` を実行
- `startNewScenario()` が生成直後に **もう一度**検証し、失敗したシナリオは表示しない
- 検証対象：
  - 編隊ラベルと寸法（AZIMUTH / RANGE / WALL / VIC / CHAMPAGNE / BOX）
  - グループ名、グループ数、TARGET グループの存在
  - B/E、高度、トラック、宣言、コンタクト数
  - 各グループのcontacts数と個別ターゲット数、ターゲットIDの一意性
  - C2 PICTURE の全文と TTS 読み上げ文字列
  - TARGET 指示と `TARGETED` ACK
  - フライトリーードの PICTURE 要求と TARGETED（プレイヤーの TARGET とは別グループ）
  - 無関係な別フライトの交信が PICTURE のグループを参照しないこと
  - 無線順序（標準4〜5通、SORT時は他エレメントSORT / SORTED / プレイヤーSORTが追加）
  - SORT対象が2 contacts、両エレメントの担当が東西で相反すること
  - SORT時の `SORTED` ACK、plain FOX 3、結合形のSORTED
  - 全グループ分の模範 FOX 3 コール
  - 古い／不整合な C2 メッセージの検出
- 検証に失敗したシナリオは破棄し、seed を進めて再生成
- 無線パネル下部に **Comms checked / Comms check failed** を常時表示
- 答え表示時にも `validateShotCall()` で再検証

### デバッグ

`?debug=1` を付けると、右下に検証レポート、グループ表、C2 メッセージ、選択中の解答が表示されます。

### セルフテスト

`tests.html` を開くと、以下をまとめて検証します。

- 500 シナリオ（EASY / HARD）の生成と C2 検証
- 1,376 件のショットコール検証
- B/E・高度・読み上げフォーマット
- トラックモード（省略 / 共通トラック / グループ別）
- SORTシナリオの両エレメントSORT / SORTED、2 contacts、plain FOX 3
- 再現性（同じ seed で同じシナリオ）
- バリデータのネガティブテスト（B/E・高度・TARGET・グループ名を壊すと検出すること）

結果はページ内とページタイトルに `PASS` / `FAIL` で表示されます。

## 設定

設定は `localStorage` に保存されます。

- **C2 PICTURE の情報量**：Easy（全グループに B/E） / Hard（アンカー以外は B/E 省略）
- **SAページの向き**：Heading up（初期値） / North up
- **別フライトの割り込み**：ON（初期値） / OFF。次のシナリオから反映
- **TTS**：ON/OFF、C2 voice、Flight voice、速度
- **左右のクリック音**：ON/OFF。TAC NET/別フライトは左、イントラは右
- Web Speech APIの音声自体は左右に定位できないため、ネットの区別はクリック音と声で行います。
- 難易度と別フライトの割り込みは次のシナリオから反映されます。その他の設定は即時反映です。

## URL パラメータ

| パラメータ | 意味 |
| --- | --- |
| `?seed=1234` | 最初のシナリオの seed を固定 |
| `?difficulty=HARD` | 難易度を上書き |
| `?debug=1` | デバッグパネルを表示 |
| `?autostart=1` | Start ダイアログをスキップ |
| `?demo=1` | 自動開始し、TARGET 受信後に C2 TARGET を選択して解答を表示（スクリーンショット用） |

## ファイル構成

```text
index.html
styles.css
favicon.svg
js/
  main.js         画面状態・UI・C2送信・答え表示
  geometry.js     方位・距離・座標変換
  format.js       B/E・高度・読み上げ表記
  calls.js        PICTURE / TARGET / ショットコール生成
  scenario.js     編隊・グループ・ランダムシナリオ生成
  validate.js     TAC C2 通信・ショットコール検証
  sa-page.js      SAページ描画・TDC操作
  radar-page.js   RDR ATTKページ描画
  speech.js       Web Speech API
  net-cue.js      ネット別の左右クリック音
  render-utils.js Canvas描画ヘルパー
tests.html
tests.js
scripts/serve.mjs
scripts/prepare-deploy.mjs
cloudflare.config.ts
package.json
pnpm-lock.yaml
pnpm-workspace.yaml
```

## 準拠・参考

- ATP 3-52.4/MCRP 3-20F.10/NTTP 6-02.9/AFTTP 3-2.8, 09 OCT 2024
  - Ch.II §3a Directive Transmissions
  - Ch.IV §3 Core Information Format
  - Ch.IV §4 GROUP Location（BULLSEYE）
  - Ch.IV §5 GROUP Altitude
  - Ch.IV §6 Track Direction
  - Ch.IV §7 Declaration
  - Ch.IV §13–16 Traditional Labels / GROUP names
  - Ch.V §5 TARGETED
  - Ch.V §5d TARGETED + FOX
  - Ch.V §6 SHOOT
  - Ch.V §8 HOSTILE Declaration During Shot Communication

本アプリは非公式の練習用ツールです。DCS: F/A-18C の画面を参考にした再現であり、Eagle Dynamics とは関係ありません。
