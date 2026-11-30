<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="logo-white.svg">
  <img src="logo.svg" alt="CPAMP" width="480">
</picture>

[![Release](https://img.shields.io/github/v/release/seakee/CPA-Manager-Plus?style=flat-square)](https://github.com/seakee/CPA-Manager-Plus/releases/latest)
[![License](https://img.shields.io/github/license/seakee/CPA-Manager-Plus?style=flat-square&color=blue)](https://github.com/seakee/CPA-Manager-Plus/blob/main/LICENSE)
[![Docker Pulls](https://img.shields.io/docker/pulls/seakee/cpa-manager-plus?style=flat-square)](https://hub.docker.com/r/seakee/cpa-manager-plus)
[![Stars](https://img.shields.io/github/stars/seakee/CPA-Manager-Plus?style=flat-square&label=stars)](https://github.com/seakee/CPA-Manager-Plus/stargazers)

面向 CPA / CLIProxyAPI 的自托管管理面板与 AI Gateway 可观测性仪表盘，覆盖请求、用量、成本、配额、失败诊断和账号健康。

在一个本地面板中管理 Provider、认证文件、OAuth、插件和配置，并持久化请求历史、成本分析与账号自动化状态。

[官网](https://cpamp.seakee.dev/) ｜ [English](README.md) ｜ [1.x 在线演示](https://cpamp-demo.seakee.dev/) ｜ [1.x 文档](https://cpamp-docs.seakee.dev/) ｜ v2 Beta [文档](https://cpamp-docs.seakee.dev/next/) ｜ [快速安装](#快速开始)

</div>

## 赞助商

<small>商业赞助 · 含推广链接</small>

<table>
  <tr>
    <td width="128" align="center" valign="middle"><a href="https://infistar.cc/register?aff=PC3AZUBX&amp;ref_source=link" target="_blank" rel="noopener noreferrer"><img src="assets/sponsors/infistar-logo.svg" alt="Infistar.cc logo" width="104"></a></td>
    <td valign="middle"><p><a href="https://infistar.cc/register?aff=PC3AZUBX&amp;ref_source=link" target="_blank" rel="noopener noreferrer">Infistar.cc</a>：Claude、GPT、Gemini、DeepSeek 等模型，一个 Key 接入，低至官方 0.1 折，省 99%。100% 官方纯血模型，上千线路安全冗余自动切换；CPAMP 用户通过专属链接注册送人民币 5 元体验额度。</p></td>
  </tr>
</table>

<sub><strong>免责声明：</strong>赞助商信息及宣传内容由赞助商提供。本区域包含商业推广返佣链接。CPAMP 不对赞助商提供的第三方服务、产品质量、安全性、稳定性及宣传承诺作出任何保证。赞助展示不代表 CPAMP 对相关服务的官方认证或推荐。</sub>

## CPAMP 可以帮你回答什么问题？

- **请求为什么失败？** 在持久化请求历史中查看失败率、状态码、受影响的模型/账号和脱敏证据。
- **成本花在哪里？** 按模型、Provider、账号、API Key、项目、渠道和时间范围拆解 Token 与预估成本。
- **账号和配额是否健康？** 查看凭证状态、配额窗口、reset 证据，以及 Codex 和 xAI 的受控自动化状态。

## 截图

<table>
  <tr>
    <td align="center">
      <strong>仪表盘</strong><br>
      <img src="img/dashboard-zh.png" alt="CPA CLIProxyAPI 管理与可观测性仪表盘" width="420">
    </td>
    <td align="center">
      <strong>请求监控</strong><br>
      <img src="img/monitoring-zh.png" alt="CPA 请求监控与失败诊断仪表盘" width="420">
    </td>
  </tr>
  <tr>
    <td align="center">
      <strong>用量分析</strong><br>
      <img src="img/usage-analytics-zh.png" alt="CPA 按模型和账号拆解用量与成本" width="420">
    </td>
    <td align="center">
      <strong>凭证管理</strong><br>
      <img src="img/credential-zh.png" alt="CPA 凭证管理列表、可用状态、用量、配额和操作" width="420">
    </td>
  </tr>
  <tr>
    <td align="center">
      <strong>凭证健康巡检</strong><br>
      <img src="img/credential-health-zh.png" alt="CPA 凭证健康巡检状态、历史和结果" width="420">
    </td>
    <td align="center">
      <strong>凭证配额</strong><br>
      <img src="img/credential-quota-zh.png" alt="CPA 凭证配额用量、当前窗口和预测" width="420">
    </td>
  </tr>
</table>

## 应该选择哪个 CPA 面板？

CPA / CLIProxyAPI 可以在 `:8317` 直接托管官方 Management Center，也可以换成 CPAMP 轻量面板。轻量面板不增加额外服务，只替换官方界面；需要持久化可观测性和长期运维时，再部署 CPAMP 完整模式。

| 选择                                                                                                     | 适合谁                                   | 入口                                    |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------- |
| 官方 [CLI Proxy API Management Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) | 希望继续使用 CPA 项目维护的上游原生 UI   | CPA `:8317/management.html`             |
| CPAMP 轻量面板                                                                                           | 只替换界面，不增加额外服务或数据库       | CPA `:8317/management.html`             |
| CPAMP 完整模式（v2 Beta）                                                                                | 需要请求历史、成本分析、账号巡检和自动化 | 安装时配置的独立管理前缀 |
| CPAMP 完整模式（1.x Stable）                                                                             | 需要请求历史、成本分析、账号巡检和自动化 | Manager Server `:18317/management.html` |

详细区别见 [如何选择 CPA 面板](https://cpamp-docs.seakee.dev/next/guide/choosing-a-panel.html)，也可以直接查看 [CPAMP 轻量面板安装指南](https://cpamp-docs.seakee.dev/next/deployment/cpa-panel.html)。

## 核心能力

### CPA 网关管理

- 管理 CPA Provider 配置，包括 Gemini、Codex、Claude、Vertex、xAI 和 OpenAI-compatible Provider。
- 维护认证文件、OAuth 登录、API Key、模型别名、优先级、插件、日志和系统配置。
- 导入官方 Sub2API OpenAI OAuth 导出，并把多账号拆分为独立的 CPA Codex 认证文件。

### v2 接入与客户端 Key

- v2 当前支持 CPA v8，内置运行时继续固定 v8.0.55。Managed 升级来源也须先满足该版本边界；旧版 CPA 应被拒绝，不作为替代运行时或正向导入路径；本版本不承诺未来主版本的资格。
- 首次安装、首次升级分别配置管理前缀和推理前缀；二者各自生成安全随机默认值，只有明确选择时才共享前缀。已有 v2 安装若只缺推理前缀，可一次性补齐，不改变已提交的管理入口。
- 普通 Client Key 保存时加密持久化并应用到 CPA。工作区区分已观察到生效、待处理和结果未知；未知操作不要盲目重复提交。不再设置人为 Key 总量上限，但保留空 Key 集与最后一把 Key 的保护。
- 从完成页或 Key 工作区复制对应客户端的协议地址。Managed 推理使用已提交的推理前缀；External 客户端直接使用外部 CPA 地址。详见[客户端接入](https://cpamp-docs.seakee.dev/next/gateway/clients.html)。

### 请求监控与失败诊断

- 将 CPA usage queue 中的请求持久化到本地 SQLite，并按账号、调用方 API Key 查看实时请求。
- 查看状态、延迟、Token、缓存、Trace 和脱敏失败证据，不暴露原始失败体。
- 使用 JSONL 导入或导出请求历史。
- 打开 [请求监控演示](https://cpamp-demo.seakee.dev/#/demo/monitoring)。

### 成本与用量分析

- 按模型、Provider、账号、认证文件、API Key、项目、渠道和时间范围拆解请求、Token、成本、延迟和失败。
- 追踪 input、output、reasoning、cache、service tier 和长上下文计费语义。
- 从 LiteLLM 和 OpenRouter 同步模型价格，并为别名或内部模型保留本地覆盖。
- 打开 [用量分析演示](https://cpamp-demo.seakee.dev/#/demo/usage-analytics)。

### 账号健康、配额与自动化

- 在浏览器本地或 Manager Server 定时巡检 Codex 和 xAI 账号。
- 在 Provider 可提供信息时展示配额窗口、reset 证据、凭证状态、工作区状态和健康信号。
- 对明确额度耗尽执行受控冷却，并将认证故障汇总到账号处理队列，支持复核与恢复。
- 打开统一的 [凭证管理演示](https://cpamp-demo.seakee.dev/#/demo/accounts)。

### 生产运维

- 使用单 Docker 容器，或 Linux、macOS、Windows 的 amd64/arm64 原生包运行；完整栈可以与 CPA 一起部署。
- 请求历史、Manager 配置、账号自动化和模型价格都保存在本地文件，不需要注册账号，也不包含遥测 SDK。
- 备份 SQLite 时同时保存 `data.key`，才能恢复加密后的 CPA Management Key。
- 如果用只读根文件系统或非 root 用户加固运行环境，需要给 SQLite 提供可写的临时目录和可写的数据库文件；参见[只读根文件系统](https://cpamp-docs.seakee.dev/next/deployment/docker.html)。

想先了解界面？可以打开[在线演示](https://cpamp-demo.seakee.dev/)。演示站只使用虚构数据，不是部署或运行模式，不能连接、管理或监控真实 CPA。

CPAMP 管理和观测 CPA / CLIProxyAPI。Managed Ingress 将带前缀的推理请求转交 CPA，由 CPA 执行模型 Provider 请求；External 客户端直接连接其 CPA 地址。

## 快速开始

### 安装脚本

按向导执行完整安装或仅安装 CPAMP：

```bash
curl -fsSLO https://raw.githubusercontent.com/seakee/CPA-Manager-Plus/main/bin/install-cpamp.sh
bash install-cpamp.sh
```

只预览操作：

```bash
CPAMP_DRY_RUN=1 bash install-cpamp.sh
```

升级、修复和管理员密钥恢复行为见 [一键安装脚本](https://cpamp-docs.seakee.dev/next/deployment/installer.html)。

### CPA + CPAMP 一起部署

```yaml
services:
  cli-proxy-api:
    image: eceasy/cli-proxy-api:latest
    restart: unless-stopped
    ports:
      - '8317:8317'
    volumes:
      - cpa-data:/app/data

  cpa-manager-plus:
    image: seakee/cpa-manager-plus:latest
    restart: unless-stopped
    ports:
      - '18317:18317'
    volumes:
      - cpa-manager-plus-data:/data

volumes:
  cpa-data:
  cpa-manager-plus-data:
```

```bash
docker compose up -d
```

打开 1.x Stable 面板 `http://<host>:18317/management.html`，从 Manager Server 日志取得 CPAMP 管理员密钥，然后在 setup 填写 CPA 地址和 CPA Management Key。`:latest` 标签是 1.x Stable。v2 Beta 请使用安装向导给出的管理入口及最终客户端地址：管理与推理默认使用不同的随机前缀，不再固定为 `/console`；`/management.html` 返回 404。

### 仅部署 CPAMP

CPA 已经在运行时：

```bash
docker run -d \
  --name cpa-manager-plus \
  --restart unless-stopped \
  -p 18317:18317 \
  -v cpa-manager-plus-data:/data \
  seakee/cpa-manager-plus:latest
```

推荐 CPA 版本：`v7.1.39+`，HTTP usage queue 至少需要 `v6.10.8+`。

## 文档

| 任务                                  | 文档                                                                                                                                                                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 选择面板和部署模式                    | [如何选择 CPA 面板](https://cpamp-docs.seakee.dev/next/guide/choosing-a-panel.html)                                                                                                                                                         |
| 不部署额外服务，直接替换官方 UI       | [CPAMP 轻量面板](https://cpamp-docs.seakee.dev/next/deployment/cpa-panel.html)                                                                                                                                                              |
| 安装并完成首次配置                    | [快速开始](https://cpamp-docs.seakee.dev/next/guide/getting-started.html)                                                                                                                                                                   |
| 查看功能、Provider 和模式边界         | [能力矩阵](https://cpamp-docs.seakee.dev/next/reference/capability-matrix.html)                                                                                                                                                             |
| 了解运行端口、密钥和请求流向          | [运行模型](https://cpamp-docs.seakee.dev/next/guide/runtime-model.html)                                                                                                                                                                     |
| 配置 Provider、凭证、配额和插件       | [AI Provider](https://cpamp-docs.seakee.dev/next/manual/ai-providers.html)、[凭证管理](https://cpamp-docs.seakee.dev/next/manual/accounts.html)、[插件管理](https://cpamp-docs.seakee.dev/next/manual/plugins.html) |
| 运维 Manager Server、备份、升级与迁移 | [Manager Server 指南](https://cpamp-docs.seakee.dev/next/operations/manager-server.html)                                                                                                                                                    |
| 备份数据或恢复丢失的管理员密钥        | [备份与恢复](https://cpamp-docs.seakee.dev/next/operations/backup.html)、[重置管理员密钥](https://cpamp-docs.seakee.dev/next/operations/reset-admin-key.html)                                                                   |
| 从旧版 CPA-Manager 迁移               | [CPA-Manager 迁移指南](https://cpamp-docs.seakee.dev/next/migration/from-cpa-manager.html)                                                                                                                                                  |
| 排查监控为空或队列问题                | [请求监控排障](https://cpamp-docs.seakee.dev/next/troubleshooting/request-monitoring.html)                                                                                                                                                  |

## 数据、隐私与安全

- CPAMP 不会回传遥测，不包含分析 SDK，也不要求注册账号。
- 外部请求只限于 CPA Gateway 及你明确配置或主动触发的 OAuth、Provider 检查、插件 Release 和模型价格同步。
- 请求历史、配置、模型价格、巡检历史和自动化状态都保存在本地文件。
- CPA Management Key 入库前会加密；备份需要同时保存 SQLite 文件和 `data.key`。
- 普通 API 和 JSONL 导出只暴露脱敏失败摘要，不返回原始失败体或保存的原始 JSON。
- CPAMP 只应用于你有权管理的流量和凭证。
- 发现疑似安全漏洞？请通过 [GitHub 私密报告](https://github.com/seakee/CPA-Manager-Plus/security/advisories/new) 提交，并参阅[安全政策](SECURITY.md)；不要在公开 Issue 中披露未修复漏洞的利用细节。

## 开发

```bash
npm install
npm run dev
npm run type-check
npm run lint
npm run test
npm run build
```

用户文档位于 [cpamp-hq/docs](https://github.com/cpamp-hq/docs)（1.x 在 `main`，v2 在 `next`）；在那边构建。

Manager Server：

```bash
cd apps/manager-server
go test ./...
go test -race ./...
go vet ./...
go run ./cmd/cpa-manager-plus
```

本地构建 Docker stack：

```bash
export SOURCE_COMMIT="$(git rev-parse HEAD)"   # 必需；缺少时构建会 fail closed
docker compose -f docker-compose.manager.yml up --build
```

## 发布

- `npm run build` 生成单文件 Panel Lite `apps/web/dist/panel/management.html`，以及多资源 Full Web `apps/web/dist/fullweb/index.html` 和 hashed assets。
- `bin/release/package-native.sh` 将面板内置到原生包。
- 发布说明按 `release/<version> -> dev -> main` 流程合入，并从已验证的
  `main` promotion merge 推送严格的 `vX.Y.Z` 或预发布 tag。
- `npm run release:validate -- --tag <tag> --content-only` 会在创建 tag 前
  校验三个必需的发布文件。
- `.github/workflows/release.yml` 支持从 `main` 手动执行 dry-run，只做校验和
  构建，不发布 GitHub Release、容器镜像或 Telegram 消息。
- 发布产物包括 `management.html`、原生包及 `linux/amd64`、`linux/arm64` Docker 镜像。
- 发布任务串行执行，缺少或不匹配的说明文件会直接失败，不再自动回退到提交
  日志；恢复规则和远端保护要求见 [`docs/release.md`](docs/release.md)。

## 致谢

- 感谢 [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) 和官方 [CLI Proxy API Management Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) 提供运行时与 WebUI 基础。
- 感谢 [Linux.do](https://linux.do/) 社区对项目推广与反馈的支持。

## 社区与反馈

- Telegram：https://t.me/cpa_mp

## 许可证

[MIT](https://github.com/seakee/CPA-Manager-Plus/blob/main/LICENSE) — Copyright 2026 Seakee。
