<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="logo-white.svg">
  <img src="logo.svg" alt="CPAMP" width="480">
</picture>

# CPAMP

[![Release](https://img.shields.io/github/v/release/cpamp-hq/cpamp?style=flat-square)](https://github.com/cpamp-hq/cpamp/releases/latest)
[![License](https://img.shields.io/github/license/cpamp-hq/cpamp?style=flat-square&color=blue)](https://github.com/cpamp-hq/cpamp/blob/main/LICENSE)
[![Docker Pulls](https://img.shields.io/docker/pulls/seakee/cpamp?style=flat-square)](https://hub.docker.com/r/seakee/cpamp)
[![Stars](https://img.shields.io/github/stars/cpamp-hq/cpamp?style=flat-square&label=stars)](https://github.com/cpamp-hq/cpamp/stargazers)

CPA / CLIProxyAPI 向けのセルフホスト管理パネルおよび AI ゲートウェイ可観測性ダッシュボード。リクエスト、使用量、コスト、クォータ、失敗診断、アカウント健全性を一元的に可視化します。

ローカルストレージに永続的なリクエスト履歴、コスト分析、アカウント自動化のデータを保持したまま、プロバイダー、認証情報、OAuth、プラグイン、各種設定を統合運用できます。

[Homepage](https://cpamp.seakee.dev/) ｜ [English](README.md) ｜ [简体中文](README_CN.md) ｜ [1.x Demo](https://cpamp-demo.seakee.dev/) ｜ [1.x Docs](https://cpamp-docs.seakee.dev/en/) ｜ v2 Beta [Docs](https://cpamp-docs.seakee.dev/next/en/) ｜ [インストール](#クイックスタート)

</div>

## スポンサー

<small>スポンサー掲載 · アフィリエイトリンク</small>

<table>
  <tr>
    <td width="128" align="center" valign="middle"><a href="https://infistar.cc/register?aff=PC3AZUBX&amp;ref_source=link" target="_blank" rel="noopener noreferrer"><img src="assets/sponsors/infistar-logo.svg" alt="Infistar.cc logo" width="104"></a></td>
    <td valign="middle"><p><a href="https://infistar.cc/register?aff=PC3AZUBX&amp;ref_source=link" target="_blank" rel="noopener noreferrer">Infistar.cc</a>：Claude、GPT、Gemini、DeepSeek などのモデルに 1 つの API キーでアクセスでき、料金は公式レートの最安 1% から。100% 正規モデル、1,000 以上の冗長ルート、自動フェイルオーバーに対応しています。CPAMP ユーザーは専用リンクからの新規登録で CNY 5 分の無料クレジットを受け取れます。</p></td>
  </tr>
</table>

<sub><strong>免責事項：</strong>スポンサー情報およびプロモーション上の主張はスポンサーによって提供されたものです。本セクションにはアフィリエイトリンクが含まれます。CPAMP はスポンサーのサービス、製品品質、セキュリティ、信頼性、または宣伝内容について一切の保証を行いません。スポンサー掲載は CPAMP による推奨や認定を意味するものではありません。</sub>

## CPAMP で何がわかるか？

- **なぜリクエストが失敗しているのか？** 永続化されたリクエスト履歴から、失敗率、ステータスコード、影響を受けたモデル／アカウント、およびマスク済みの証跡を確認できます。
- **どこにコストがかかっているのか？** モデル、プロバイダー、アカウント、API キー、プロジェクト、チャネル、期間ごとにトークン数と推定コストを分解して把握できます。
- **アカウントとクォータは健全か？** 認証情報の状態、クォータウィンドウ、リセット証跡、および Codex / xAI アカウントに対する制御された自動化の状態を確認できます。

## スクリーンショット

<table>
  <tr>
    <td align="center">
      <strong>ダッシュボード</strong><br>
      <img src="img/dashboard.png" alt="CPA CLIProxyAPI 管理および可観測性ダッシュボード" width="420">
    </td>
    <td align="center">
      <strong>リクエスト監視</strong><br>
      <img src="img/monitoring.png" alt="CPA リクエスト監視および障害診断ダッシュボード" width="420">
    </td>
  </tr>
  <tr>
    <td align="center">
      <strong>使用量分析</strong><br>
      <img src="img/usage-analytics.png" alt="モデルおよびアカウント別の CPA 使用量・コスト分析" width="420">
    </td>
    <td align="center">
      <strong>認証情報管理</strong><br>
      <img src="img/credential.png" alt="可用性、使用量、クォータ、操作を含む CPA 認証情報管理一覧" width="420">
    </td>
  </tr>
  <tr>
    <td align="center">
      <strong>認証情報の健全性点検</strong><br>
      <img src="img/credential-health.png" alt="CPA 認証情報の健全性点検ステータス、履歴、および結果" width="420">
    </td>
    <td align="center">
      <strong>認証情報クォータ</strong><br>
      <img src="img/credential-quota.png" alt="CPA 認証情報のクォータ使用量、現在のウィンドウ、および予測" width="420">
    </td>
  </tr>
</table>

## どのパネルを選ぶべきか？

CPA / CLIProxyAPI は、公式の Management Center または CPAMP 軽量パネル（Lightweight Panel）のいずれも `:8317` 上で直接配信できます。軽量パネルは別サービスを追加することなく公式 UI のみを置き換えます。永続的な可観測性や長期運用機能も必要な場合は、CPAMP フルモード（Full Mode）をデプロイしてください。

| 選択肢 | 適している用途 | エントリポイント |
| --- | --- | --- |
| 公式 [CLI Proxy API Management Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) | CPA プロジェクトがメンテナンスするアップストリーム UI をそのまま利用したい場合 | CPA `:8317/management.html` |
| CPAMP 軽量パネル | 別サービスやデータベースを追加せずに UI だけを置き換えたい場合 | CPA `:8317/management.html` |
| CPAMP フルモード（v2 Beta） | リクエスト履歴、コスト分析、アカウント点検、自動化が必要な場合 | インストールごとに設定する管理プレフィックス |
| CPAMP フルモード（1.x Stable） | リクエスト履歴、コスト分析、アカウント点検、自動化が必要な場合 | Manager Server `:18317/management.html` |

詳細な比較は [CPA パネルの選び方](https://cpamp-docs.seakee.dev/next/en/guide/choosing-a-panel.html) を参照するか、CPA に直接 [CPAMP 軽量パネルをインストール](https://cpamp-docs.seakee.dev/next/en/deployment/cpa-panel.html) してください。

## コア機能

### CPA ゲートウェイ管理

- Gemini、Codex、Claude、Vertex、xAI、および OpenAI 互換プロバイダーを含む CPA プロバイダー設定を管理できます。
- 認証ファイル、OAuth ログイン、API キー、モデルエイリアス、優先度、プラグイン、ログ、およびシステム設定を一元管理できます。
- 公式の Sub2API OpenAI OAuth エクスポートを取り込み、複数アカウントを個別の CPA Codex 認証ファイルに分割できます。

### v2 アクセスとクライアントキー

- v2 は CPA v8 に対応しており、同梱ランタイムは v8.0.55 に固定されています。Managed アップグレード元の環境も、すでにこのバージョン境界を満たしている必要があります。これより古い CPA リリースは拒否され、代替ランタイムや正常なインポート経路としてはサポートされません。また、将来のメジャーバージョンはこのリリースの検証対象外です。
- 初回インストールおよび初回アップグレードでは、管理プレフィックスと推論プレフィックスをそれぞれ独立して設定します。各プレフィックスには安全なランダム既定値が用意されており、両者でプレフィックスを共有する場合は明示的な選択が必要です。推論プレフィックスのみが欠落している既存の v2 環境では、管理エントリを変更することなく推論プレフィックスを 1 度だけ補完できます。
- 通常のクライアントキー（Client Key）を保存すると、暗号化して永続化されたうえで CPA に適用されます。ワークスペースは、実際に有効化が観測された状態と保留中または結果不明の状態を明確に区別します。結果不明の変更操作を闇雲に繰り返さないでください。キー総数に対する人為的な上限はありませんが、空のキーセットや最後の 1 本のキーに対する保護は維持されます。
- 完了ページまたはキーワークスペースから、クライアント別のプロトコルアドレスをコピーできます。Managed 推論では確定済みの推論プレフィックスを使用し、External クライアントは外部 CPA URL を直接利用します。詳細は [クライアントアクセス](https://cpamp-docs.seakee.dev/next/en/gateway/clients.html) を参照してください。

### リクエスト監視と障害診断

- CPA の使用量キューからのリクエストをローカル SQLite に永続化し、アカウント、クライアント API キー、リアルタイムリクエストビューから検索できます。
- 生の失敗レスポンス本文を公開することなく、ステータス、レイテンシ、トークン、キャッシュ、トレース、およびマスク済みの失敗証跡を確認できます。
- リクエスト履歴を JSONL 形式でエクスポート／インポートできます。
- [リクエスト監視デモ](https://cpamp-demo.seakee.dev/#/demo/monitoring) を開く。

### コストと使用量分析

- モデル、プロバイダー、アカウント、認証情報、API キー、プロジェクト、チャネル、期間ごとに、呼び出し回数、トークン数、コスト、レイテンシ、失敗数を分解して分析できます。
- 入力（input）、出力（output）、推論（reasoning）、キャッシュ（cache）、サービスティア、ロングコンテキストの料金体系に対応しています。
- モデル価格はまず models.dev から同期し、フォールバックとして LiteLLM と OpenRouter を利用できます。エイリアスや社内モデル向けのローカル上書き設定にも対応しています。
- [使用量分析デモ](https://cpamp-demo.seakee.dev/#/demo/usage-analytics) を開く。

### アカウント健全性・クォータ・自動化

- Codex および xAI アカウントをブラウザローカルまたは Manager Server のスケジュール実行で点検できます。
- プロバイダーから取得可能な場合に、クォータウィンドウ、リセット証跡、認証情報の状態、ワークスペースの状態、およびプロバイダー固有の健全性シグナルを読み取ります。
- クォータ消費に対して制御されたクールダウンを適用し、認証情報の障害をアカウントアクションキューへ送って確認および復旧を行えます。
- 統合された [アカウント管理デモ](https://cpamp-demo.seakee.dev/#/demo/accounts) を開く。

### 本番運用

- CPAMP フルモードは単一の Docker コンテナとして、または v2 Beta 向けのネイティブ Linux パッケージとして実行できます。1.x におけるネイティブプラットフォーム対応については 1.x ドキュメントを参照してください。
- リクエスト履歴、Manager 設定、自動化の状態、モデル価格はすべてローカルファイルに保存され、アカウント登録やテレメトリ SDK は一切不要です。
- 暗号化された CPA Management Key を復元できるよう、SQLite ファイルは必ず `data.key` とあわせてバックアップしてください。
- 読み取り専用ルートファイルシステムや非 root ユーザーでランタイムを堅牢化する場合は、SQLite に書き込み可能な一時ディレクトリと書き込み可能なデータベースファイルを提供してください。詳細は [読み取り専用ルートファイルシステム](https://cpamp-docs.seakee.dev/next/en/deployment/docker.html) を参照してください。

まず UI を試してみたい場合は、[ライブデモ](https://cpamp-demo.seakee.dev/) を開いてください。デモサイトでは架空のデータのみを使用しています。デプロイ形態や実行モードではなく、実際の CPA インスタンスへの接続・管理・監視はできません。

CPAMP は CPA / CLIProxyAPI を管理および観測します。Managed Ingress はプレフィックス付きの推論リクエストを CPA へルーティングし、CPA がモデルプロバイダーへの通信を実行します。External クライアントは各自の CPA URL へ直接接続します。

## クイックスタート

### インストーラー（1.x Stable）

ガイド付きで 1.x フルスタックまたは CPAMP のみをデプロイする場合：

```bash
curl -fsSLO https://raw.githubusercontent.com/cpamp-hq/cpamp/main/bin/install-cpamp.sh
bash install-cpamp.sh
```

デプロイせずに事前プレビューする場合：

```bash
CPAMP_DRY_RUN=1 bash install-cpamp.sh
```

アップグレード、修復、および管理者キーの復旧手順については [1.x インストーラーガイド](https://cpamp-docs.seakee.dev/en/deployment/installer.html) を参照してください。このインストーラーは引き続き 1.x のイメージ名（`seakee/cpa-manager-plus:latest`）およびサービス名を使用します。

### Docker（v2 Beta）

`CPAMP_VERSION` には公開済みの v2 Beta Docker タグ（先頭の `v` を除いた値）を設定し、`CPAMP_PUBLIC_ORIGIN` には外部から到達可能な HTTP(S) オリジン（必要に応じてポート番号を含む）を設定してください。`-full` イメージには CPA が同梱されており、`-full` を付けないタグでは既存の CPA v8 インスタンスに接続できます。イメージは `ghcr.io/cpamp-hq/cpamp` からも取得できます。

```bash
docker run -d \
  --name cpamp \
  --restart unless-stopped \
  -p 18317:18317 \
  -v cpamp-data:/data \
  -e CPAMP_PUBLIC_ORIGIN="$CPAMP_PUBLIC_ORIGIN" \
  seakee/cpamp:"${CPAMP_VERSION}-full"
docker exec -u 10002:10002 cpamp cpamp initialize
```

`cpamp initialize` が出力する短時間有効な Handoff リンクを開き、ウィザードに表示される管理アドレスおよびクライアントアドレスを使用してください。管理用と推論用には別々のプレフィックスが割り当てられ、`/management.html` は Full Web のエントリポイントではありません。Docker Compose 構成や外部 CPA との連携手順については [v2 Docker ガイド](https://cpamp-docs.seakee.dev/next/en/deployment/docker.html) を参照してください。

## ドキュメント

| タスク | ガイド |
| --- | --- |
| 適切なパネルとデプロイモードを選択する | [CPA パネルの選び方](https://cpamp-docs.seakee.dev/next/en/guide/choosing-a-panel.html) |
| 別サービスをデプロイせずに公式 UI を置き換える | [CPAMP 軽量パネル](https://cpamp-docs.seakee.dev/next/en/deployment/cpa-panel.html) |
| インストールと初回セットアップを完了する | [はじめに](https://cpamp-docs.seakee.dev/next/en/guide/getting-started.html) |
| サポート対象の機能とモードを確認する | [機能マトリクス](https://cpamp-docs.seakee.dev/next/en/reference/capability-matrix.html) |
| ランタイムポート、キー、リクエストフローを理解する | [ランタイムモデル](https://cpamp-docs.seakee.dev/next/en/guide/runtime-model.html) |
| プロバイダー、認証情報、クォータ、プラグインを設定する | [AI プロバイダー](https://cpamp-docs.seakee.dev/next/en/manual/ai-providers.html)、[アカウント](https://cpamp-docs.seakee.dev/next/en/manual/accounts.html)、[プラグイン管理](https://cpamp-docs.seakee.dev/next/en/manual/plugins.html) |
| Manager Server の運用、バックアップ、アップグレード、移行を行う | [Manager Server ガイド](https://cpamp-docs.seakee.dev/next/en/operations/manager-server.html) |
| データをバックアップする、または紛失した管理者キーを復旧する | [バックアップと復元](https://cpamp-docs.seakee.dev/next/en/operations/backup.html)、[管理者キーのリセット](https://cpamp-docs.seakee.dev/next/en/operations/reset-admin-key.html) |
| 旧 CPA-Manager から移行する | [CPA-Manager からの移行](https://cpamp-docs.seakee.dev/next/en/migration/from-cpa-manager.html) |
| 空の監視画面やキューの問題を診断する | [トラブルシューティング](https://cpamp-docs.seakee.dev/next/en/troubleshooting/request-monitoring.html) |

## データ・プライバシー・セキュリティ

- CPAMP はテレメトリを外部送信せず、分析 SDK も含まず、アカウント登録も不要です。
- 外部への通信は、CPA ゲートウェイおよびユーザーが明示的に設定または実行した連携機能（OAuth、プロバイダーチェック、プラグインリリース取得、モデル価格同期など）に限定されます。
- リクエスト履歴、設定、モデル価格、点検履歴、自動化の状態はすべてローカルファイルに保存されます。
- CPA Management Key は SQLite への永続化前に暗号化されます。バックアップには SQLite ファイルと `data.key` の両方が必要です。
- 通常の API および JSONL エクスポートではマスク済みの失敗サマリーのみが返され、生の失敗レスポンス本文や保存済みの生 JSON は公開されません。
- CPAMP は、運用権限を有するトラフィックおよび認証情報に対してのみ使用することを想定しています。
- セキュリティ脆弱性の疑いがある場合は、公開 Issue に未修正の検証詳細を記載せず、[GitHub で非公開報告](https://github.com/cpamp-hq/cpamp/security/advisories/new) のうえ [セキュリティポリシー](SECURITY.md) に従ってください。

## 開発

```bash
npm install
npm run dev
npm run type-check
npm run lint
npm run test
npm run build
```

ユーザードキュメントは [cpamp-hq/docs](https://github.com/cpamp-hq/docs)（1.x は `main`、v2 は `next`）で管理されています。ドキュメントのビルドはそちらのリポジトリで行ってください。

Manager Server：

```bash
cd apps/manager-server
go test ./...
go test -race ./...
go vet ./...
go run ./cmd/cpa-manager-plus
```

ローカルで Docker スタックをビルドする場合：

```bash
export SOURCE_COMMIT="$(git rev-parse HEAD)"   # 必須；未設定の場合ビルドは fail-closed で停止します
docker compose -f docker-compose.manager.yml up --build
```

## リリース

- `npm run build` により、単一ファイル版の軽量パネル `apps/web/dist/panel/management.html` と、ハッシュ付きアセットを含むマルチリソース構成の Full Web `apps/web/dist/fullweb/index.html` が生成されます。
- `bin/release/package-native.sh` はネイティブパッケージにパネルを埋め込みます。
- 1.x リリースでは `release/<version> -> dev -> main` のフローでリリースノートを作成し、検証済みの `main` 昇格マージから厳密な `vX.Y.Z` またはプレリリースタグをプッシュします（v2 Beta のブランチおよびタグ運用については [`docs/release.md`](docs/release.md) を参照してください）。
- タグを作成する前に、`npm run release:validate -- --tag <tag> --content-only`（v2 Beta の場合は `--mode notes --allow-v2-beta`）で必須リリースファイル（1.x は `zh`/`en` リリースノートと Telegram 投稿の 3 ファイル、v2+ は `zh`/`en`/`ja` の 3 言語リリースノートと Telegram 投稿の 4 ファイル）を検証します。
- `.github/workflows/release.yml` では `main`（v2 Beta リハーサル時は `v2` も可）から `workflow_dispatch` によるドライランを実行でき、GitHub Release・コンテナイメージ・Telegram 通知を公開せずに検証とビルドのみを行います。
- リリースアセットには `management.html`、ネイティブパッケージ、Docker イメージ（`linux/amd64`、1.x では `linux/arm64` も対象）が含まれます。
- リリース公開は直列化されており、コミットログへの自動フォールバックはありません。リリースノートが不足している場合や内容が一致しない場合は fail-closed で停止します。リカバリー手順や必要なリポジトリ保護設定については [`docs/release.md`](docs/release.md) を参照してください。

## 謝辞

- ランタイムおよび WebUI の基盤を提供している [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) と公式の [CLI Proxy API Management Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) に感謝します。
- プロジェクトの周知とフィードバックをいただいている [Linux.do](https://linux.do/) コミュニティに感謝します。

## ライセンス

[MIT](https://github.com/cpamp-hq/cpamp/blob/main/LICENSE) — Copyright 2026 Seakee.
