<div align="center">

# DataWork Agent Plugin

**CelHive DataWork 官方 Agent Plugin 分发包。**

内置 6 项场景化专业 Skill、完整 `dw` CLI 与跨平台 MCP 一键接入工具，安全连接 DataWork 知识库。

[![版本](https://img.shields.io/badge/version-1.5.1-orange)](CHANGELOG.md)
[![Agent Plugins](https://img.shields.io/badge/Agent_Plugins-1.0.0-0969da)](plugin.json)
[![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP-1f883d)](#概览两套独立-mcp-端点)
[![Node.js](https://img.shields.io/badge/Node.js-24.x-339933?logo=nodedotjs&logoColor=white)](docs/dw.md)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)

[最新更新](#最新更新) · [内置 Skills](#内置-skills-总览共-6-项) · [MCP 端点](#概览两套独立-mcp-端点) · [快速接入](#1-准备工作一键登录或获取凭证) · [dw CLI](docs/dw.md) · [多服务器隔离](#3-多服务器--独立租户实例接入指南不同服务器如何处理) · [更新记录](CHANGELOG.md)

</div>

> **插件状态：** v1.5.1（与 DataWork 主应用同步发版，遵循 Agent Plugins 1.0.0 规范）。支持 **Codex CLI**、**Antigravity CLI (`agy`)**、**Claude Code**、**Cursor**、**WorkBuddy**、**Qoder** 及任意 Streamable HTTP MCP 客户端。**WorkBuddy 用户请先看[独立接入步骤](#23-workbuddy)**（安装 Skills 后还需添加、信任并启用 MCP 连接器，再完成 OAuth 授权）。

## 最新更新

**v1.5.1 · 2026 年 12 月**

- **异步编目、两级 SKOS 治理、近似范例对齐、外置质检回写与 HITL 闭环（#451–#454、#461）：** 新增第 6 项内置 Skill `datawork-async-catalog`（服务端手动网页上传与外部 CLI/MCP Agent 共用同一份 Skill 事实源）与 `dw-catalog.mjs` 模块，提供 `dw catalog policy|pending|exemplars|apply|review [--interactive]|approve [--learn-alias]|reject|rollback`、`dw vocab bind|unbind|clone|confirm|resolve-oov` 以及 `dw doc duplicates [--scan] [--threshold] [--interactive]` / `duplicate-resolve`；System MCP（`/v1/mcp`）新增 9 个编目/范例/外置质检/HITL 工具，总数扩展至 **43 个工具**。
- **完整纯 CLI（`dw`）独立模式（#434、#436）：** 具备 Shell 能力的宿主只需配置 `DATAWORK_ORIGIN` 与 `DATAWORK_SYSTEM_TOKEN`（或 `--oauth`），即可无需挂载 MCP Server 一站式完成中台核心管理与数据操作，新增 5 个模块：`dw-catalog.mjs`（异步编目、范例检索、两级词表与 HITL 交互审批）、`dw-sources.mjs`（数据源连接 CRUD/浏览/核验/同步与 Edge Token，严格 `--secret-env`/`--secret-file` 零明文密钥注入）、`dw-assets.mjs`（多模态快照预览、原子按需寻址、时间码检片）、`dw-plugins.mjs`（`dw org list`、脱敏 `dw model list` 与平台+企业两级实时鉴权插件配置控制面）以及 `dw-faq.mjs`（FAQ 全生命周期），并补齐 `dw kb get|update|delete|settings` 与 `--type data`/`--storage-policy` 建库。
- **System MCP（`/v1/mcp`）扩展至 43 个工具（#364、#426、#432、#451–#454、#461）：** 在文档治理工具基础上，覆盖数据知识库只读 SQL/统计（`list_data_tables`、`query_data_table`）、多模态资产快照预览（`get_asset_preview`）、音视频时间码检索（`search_media_segments`）、原子化两步按需寻址（`resolve_asset_access`），以及异步编目、待编目队列、近似范例检索、外置质检回写与 HITL 审批/去重（`apply_catalog_suggestion`、`rollback_catalog_suggestion`、`list_catalog_review_queue`、`list_pending_catalog_files`、`find_catalog_exemplars`、`resolve_catalog_review`、`list_duplicate_candidates`、`resolve_duplicate_candidate`、`submit_external_qc_writeback`）。
- **内置 6 项专业 Skill 与实例托管分发（#381、#400、#451）：** 包含 `datawork-schema-design` 按需标准建模 Skill 与 `datawork-async-catalog` 渐进式异步编目 Skill，并通过 `update-plugin.mjs` 支持实例/公开仓更新检测、SHA-256 校验与一键回滚。完整版本变更见 [CHANGELOG.md](CHANGELOG.md)，完整命令行参考见 [dw CLI 使用指南](docs/dw.md)。

## 内置 Skills 总览（共 6 项）

| Skill 名称 | 触发场景与核心职责 |
| --- | --- |
| `datawork-auth-setup` | **服务器确认与登录认证**。先请用户确认地址，再检查服务并启动 OAuth 登录。支持个人及管理员 Token、多服务器配置和错误排查。 |
| `datawork-upload-ingest` | **建库、上传、状态追踪与发布闭环**：前置检查 `capabilities`、发现并选择文档库、空库时 `create_knowledge_base` + 轮询 `get_job`、单文件 `upload_ref` / 批量 `upload_documents_batch` / 外部数据源同步、失败重试/取消及 `ready` → `publish_document_version` 显式发布 |
| `datawork-knowledge` | **查知识、检索改写优化与精确证据/原件获取**：文档库混合检索与显式页码定向、空命中/低相关度时的拆解改写→文件锁定→关系追踪→版本核验优化循环、严格引用保留、`get_document_source`（≤10 MiB）与 REST 大文件回退及防提示词注入 |
| `datawork-file-search` | **查文件、筛选标签/画像字段、文件关系与批量分析编排**：先用 `list_knowledge_bases(include_document_fields=true)` 发现真实字段 Schema、严格按 `tags`/`date`/`text`/`number` 构造过滤、零查询分页排序、`get_file_relations` 关联文件追溯及客户端侧跨文件批量抽取与溯源导出指引 |
| `datawork-schema-design` | **文档类型分类与字段 Schema 建模**：按用户场景按需加载档案/公文/合同采购/财报/工程标准参考（`DCTERMS`/`SKOS`/`RiC-O`/`GB/T 9704`/`DA/T 46`/`FIBO`/`UBL`/`XBRL`/`IEC 61355`/`DITA`），生成 `vocab.json` / `profile.json` / `.dwmeta.yaml` 并经 `dw vocab\|profile apply --dry-run` 安全下发 |
| `datawork-async-catalog` | **渐进式异步编目、双路径/逻辑命名与外置质检回写**：与服务端手动网页上传共用唯一 Skill；按 Tier 0 外壳 → Tier 1 大纲/2A 快照 → Tier 2 首页精读逐层升级，经 `list_pending_catalog_files` 拉取待编目文件、经 `find_catalog_exemplars` 对齐库内人工定稿范例，支持软门禁待审队列、OOV 新词治理、一键回滚与 `qc:*` 外置质检回写 |

---

## 接入模式选型：纯 CLI（`dw`）vs 纯 MCP（二选一，无需混用）

| 宿主类型 | 推荐接入模式 | 覆盖能力 |
| --- | --- | --- |
| **具备 Shell 能力的 Agent / 开发终端**（Claude Code、Codex、Antigravity、GIAWork、CI/CD） | **纯 CLI（`dw`）**（只需设置 `DATAWORK_ORIGIN` + `DATAWORK_SYSTEM_TOKEN` 或 `--oauth`，**无需配置 MCP Server**） | **100% 全能力闭环**：组织与模型发现（`dw org`/`model`）、中台插件配置控制面（`dw plugin` 平台/企业级启停、模型/作用域/Chart/DataDoctor/Semantica 开关）、建库/更新/设置/删除（含 `type=data` 与 `storage_policy`）、数据源连接 CRUD/浏览/核验/同步与 `dw-edge` Token 管理（`dw source`，仅支持 `--secret-env`/`--secret-file` 零明文注入）、FAQ 管理（`dw faq`）、多模态快照/寻址/时间码检索（`dw asset`）、数据知识库只读 SQL/统计（`dw data`）、大文件上传/目录同步/下载与文档全生命周期治理（`dw file`/`ingest`/`doc`/`search`） |
| **无 Shell 的对话客户端 / 自动化问答 Bot**（WorkBuddy、Cursor Chat、网页 Chat、企微/钉钉 Bot） | **纯 MCP**（`/v1/mcp` 或 `/v1/mcp/agent`） | **实时按用户权限生效的检索、L1/L2 渐进阅读、多模态预览/寻址、数据表分析与受控元信息治理**；出于零密钥安全边界，数据源连接凭据创建仅在 Web UI 或本地 `dw source` CLI 执行 |

> 完整 `dw` 命令行参考（含 `dw kb`、`dw source`、`dw asset`、`dw data`、`dw file`、`dw ingest`、`dw doc`、`dw search`）见 [dw CLI 使用指南](docs/dw.md)。

---

## 概览：两套独立 MCP 端点

DataWork 提供两套权限完全隔离的无状态 **Streamable HTTP** MCP 端点：

| Server 名称 | 端点路径 | 凭证类型 | 权限边界与工具能力 |
| --- | --- | --- | --- |
| `datawork-system` | `POST /v1/mcp` | **MCP OAuth 2.1（`dw_oat_...`，一键浏览器登录）** 或 **个人/管理员签发 Token（`dw_sys_...`）** | **实时按登录用户权限生效**（每次调用重检企业、组织、角色、知识库范围与下载策略），提供 **43 个工具**：健康与诊断自检、知识库发现、虚拟目录树与 L1/L2 渐进阅读、混合检索/文件检索/跨文件证据比对、数据知识库只读 SQL 查询（`list_data_tables`/`query_data_table`）、多模态快照预览/时间码检索/原子按需寻址（`get_asset_preview`/`search_media_segments`/`resolve_asset_access`）、异步渐进编目/近似范例检索/外置质检回写/HITL 审批与去重（`apply_catalog_suggestion`/`find_catalog_exemplars`/`resolve_catalog_review`/`list_duplicate_candidates`/`submit_external_qc_writeback` 等 9 个工具）、文件关联查询与手动 link/unlink、受下载策略保护的原件获取（`get_document_source`）、元信息热更新、受控归档/物理删除、版本与任务管理、外部数据源同步及可选受控写操作 |
| `datawork-agent-bot` | `POST /v1/mcp/agent` | 专用 Bot 凭证（`dw_mcp_...`） | 仅限于已发布的 `qa_agent` 业务场景 × 已启用的 `wecom_mcp_server` 连接器 × 绑定知识库交集，提供 **4 个工具**：`ask_agent`、`get_agent_info`、`health_check`、`get_agent_file` |

> **零密钥安全边界**：请始终通过客户端原生密钥管理或环境变量注入 Token。切勿将任何真实 Token 写入本仓库、`mcp.json`、Skill、提示词或 Git 提交历史。

---

## 1. 准备工作：一键登录或获取凭证

只需知道您的 DataWork 实例地址（`DATAWORK_ORIGIN`，如 `https://datawork.example.com`），即可按以下三种方式任选其一完成认证：

通过 Agent 接入时，先[交互确认服务器](#先确认服务器)。确认由 Skill 在对话中执行。手动调用客户端命令或 Token 配置脚本时，请自行核对目标地址。

### 方式 0（推荐 · 免管理员/免复制 Token）：标准 MCP OAuth 2.1 + PKCE 一键登录
当实例开启 `RAG_MCP_ENABLED=true` 时，DataWork 自动提供标准 RFC 9728 / RFC 8414 / RFC 7591 MCP OAuth 2.1 服务（`/.well-known/oauth-protected-resource`、`/.well-known/oauth-authorization-server`、`/v1/oauth/register`、`/oauth/authorize`、`/v1/oauth/token`、`/v1/oauth/revoke`）：
1. 在支持 MCP OAuth 的客户端（Claude Code、Cursor、Codex、VS Code 等）中直接填入服务地址 `https://datawork.example.com/v1/mcp`（无需手工配置 Header 或 Token）。
2. 客户端首次连接收到 `401` + `WWW-Authenticate` 后，自动完成动态客户端注册并拉起浏览器打开 `/oauth/authorize` 登录授权页。
3. 使用个人 DataWork 账号登录并选择授权企业后即自动签发短期 `dw_oat_...` Access Token 与自动轮换 Refresh Token，**全程无需 IT 或企业管理员介入**；随时可在「个人菜单 → Agent 插件与 MCP 接入」（`/settings/plugins`）一键撤销会话。

### 方式 A：接入 System MCP（`dw_sys_...`，个人自助签发或管理员签发）
1. **个人自助签发（推荐，无需联系管理员）**：任意已登录成员点击左下角账户菜单 → **Agent 插件与 MCP 接入**（`/settings/plugins`），即可为本人签发 1–90 天有效期的 `dw_sys_...` Token（实时继承本人权限，管理员仍可在后台审计与强制吊销）。
2. **管理员集中签发**：企业管理员也可登录 DataWork 后台，进入 **插件市场 → 系统插件 Token**（`/admin/plugins`），页面顶部会显示当前实例的运行模式（`只读模式` / `已开放写入功能`）与版本号，选择目标用户与客户端类型（`codex`、`agy`、`claude`、`workbuddy`、`qoder`、`cursor`、`other`）签发 Token（1–90 天）。
3. 签发成功后，页面会自动弹出一次性**「一键接入配置卡片」**：
   - 自动基于当前实例地址派生隔离名称 `datawork-<slug>` 与推荐环境变量 `DATAWORK_<SLUG>_TOKEN`；
   - 支持切换 **Codex** / **AGY** / **Claude** / **通用 JSON** 四种接入视图并一键复制接入命令与首测验证提示词（其中 Codex 通过 `--bearer-token-env-var` 仅保存环境变量名；AGY / Claude 在本机注册时由当前 Shell 展开环境变量写入本机客户端配置，切勿外泄或提交本机配置文件）；
   - 请立即复制明文 Token 存入本地密钥管理或 Shell 环境变量；**关闭卡片后页面会立即清除明文且不可回看**。
4. 设备退役或测试结束后，可在 `/settings/plugins` 或 `/admin/plugins` 立即吊销（实时生效，后续请求立即返回 HTTP `401`）。

### 方式 B：接入 Agent Bot MCP（`dw_mcp_...`，面向自动化问答场景）
1. 在 **业务场景**（`/admin/scenarios`）发布 `qa_agent` 场景并绑定 `wecom_mcp_server` 连接器。
2. 在 **外部连接 → 对外 Agent MCP 服务**（`/admin/connectors`）开启 `mcp-enabled` 开关，签发专用 `dw_mcp_...` 凭证。
3. 可在 **插件市场 → Agent 插件使用统计**（`/admin/plugins`）查看聚合调用量、耗时与客户端分布。

---

## 2. 客户端安装与配置

### 2.0 跨平台统一一键安装脚本（Codex / AGY / Claude / JSON，支持 macOS / Linux / Windows）

仓库内置零依赖 Node.js 脚本 `configure-datawork-mcp.mjs`，可自动检测本机已安装的客户端（`codex` / `agy` / `claude`，或输出标准 JSON）、自动完成 `/v1/health/ready` 探活、按 Token 前缀自动路由端点并可选执行 `health_check` 实时验收：

```sh
export DATAWORK_ORIGIN="https://datawork.example.com"
export DATAWORK_SYSTEM_TOKEN="dw_sys_..."

# 自动检测客户端 + 多实例隔离命名 + 注册后自动调用 health_check 自检
node ./configure-datawork-mcp.mjs --auto-name --verify

# 显式指定客户端（例如 AGY 并同时安装本机插件 Skill，或 --json 输出结构化结果给 AI Agent）
node ./configure-datawork-mcp.mjs --client agy --install-plugin --auto-name --verify --json

# 仅预演检查，不修改本机配置（输出已脱敏命令）
node ./configure-datawork-mcp.mjs --auto-name --dry-run --json
```

> Windows PowerShell 同样适用：先设置 `$env:DATAWORK_ORIGIN` 与 `$env:DATAWORK_SYSTEM_TOKEN`，再执行 `node .\configure-datawork-mcp.mjs --auto-name --verify`。

### 2.1 Codex CLI

#### ① 安装 `datawork-knowledge` Skill

- **方式 1：作为本地 Codex Marketplace 克隆（推荐）**
  本仓库根目录已内置标准清单 `.agents/plugins/marketplace.json`（`source.path: "./"`）：
  ```sh
  git clone https://github.com/CelHive-AI/datawork-agent-plugin.git ~/codex-marketplaces/datawork
  ```
  在 Codex 客户端中将 `~/codex-marketplaces/datawork` 注册为本地插件市场后，安装并启用 `datawork-agent@datawork` 即可加载 `datawork-knowledge` Skill。

- **方式 2：直接复制全部 Skill 目录（无需配置 Marketplace，即插即用）**
  ```sh
  git clone https://github.com/CelHive-AI/datawork-agent-plugin.git /tmp/datawork-agent-plugin
  mkdir -p ~/.codex/skills
  cp -R /tmp/datawork-agent-plugin/skills/* ~/.codex/skills/
  ```
  > 如需按项目生效，也可将 `skills/*` 复制到目标项目的 `.agents/skills/`。

#### ② 注册 MCP 服务

先将环境变量持久化到你的 Shell 配置文件（如 `~/.zshrc`、`~/.bashrc`）或系统密钥管理中，**避免重开终端后客户端读不到 Token 而报 `400/401`**：

```sh
export DATAWORK_ORIGIN="https://datawork.example.com"
export DATAWORK_SYSTEM_TOKEN="dw_sys_..."
```

- **macOS / Linux（使用仓库自带脚本，自动校验并防误覆盖）**：
  ```sh
  cd ~/codex-marketplaces/datawork
  ./configure-codex-system-mcp.sh
  codex mcp get datawork-system
  ```
- **Windows / 任意平台（直接使用 `codex` 命令，无需运行 `.sh`）**：
  ```sh
  codex mcp add datawork-system \
    --url "$DATAWORK_ORIGIN/v1/mcp" \
    --bearer-token-env-var DATAWORK_SYSTEM_TOKEN
  codex mcp get datawork-system
  ```
- **同一台机器连接多个隔离 DataWork 环境（支持 `--auto-name` 自动推导命名）**：
  ```sh
  # 方式 1：加 --auto-name 按 DATAWORK_ORIGIN 子域名自动推导 server 名与环境变量名
  # 例如 https://tenant-a.example.com -> server: datawork-tenant-a，优先读取 DATAWORK_TENANT_A_TOKEN
  export DATAWORK_TENANT_A_TOKEN="dw_sys_..."
  DATAWORK_ORIGIN="https://tenant-a.example.com" ./configure-codex-system-mcp.sh --auto-name

  # 方式 2：显式指定 DATAWORK_MCP_NAME 与 DATAWORK_TOKEN_ENV_VAR
  DATAWORK_ORIGIN="https://tenant-a.example.com" \
  DATAWORK_MCP_NAME="datawork-tenant-a" \
  DATAWORK_TOKEN_ENV_VAR="DATAWORK_TENANT_A_TOKEN" \
    ./configure-codex-system-mcp.sh
  ```
- **按需额外注册 Agent Bot MCP**（脚本也会根据 `dw_mcp_` 前缀自动路由到 `/v1/mcp/agent`）：
  ```sh
  export DATAWORK_AGENT_BOT_TOKEN="dw_mcp_..."
  DATAWORK_ORIGIN="https://datawork.example.com" \
  DATAWORK_TOKEN_ENV_VAR="DATAWORK_AGENT_BOT_TOKEN" \
    ./configure-codex-system-mcp.sh
  ```

> 说明：如从上游 monorepo 检出安装而非独立分发仓，请使用 `./plugins/datawork-agent` 作为插件目录路径。

---

### 2.2 Antigravity CLI (`agy`) — 已通过端到端实测

在本仓库根目录执行插件校验与安装（自动加载 `datawork-knowledge` Skill）：

```sh
git clone https://github.com/CelHive-AI/datawork-agent-plugin.git
cd datawork-agent-plugin

agy plugin validate . --strict --json
agy plugin install .
agy plugin list --json
```

> 如从 monorepo 检出安装，请将上述命令中的 `.` 替换为 `./plugins/datawork-agent`。

注册 MCP 服务（按需注册一个或两个）：

```sh
export DATAWORK_ORIGIN="https://datawork.example.com"
export DATAWORK_SYSTEM_TOKEN="dw_sys_..."

# 用户级 System MCP（/v1/mcp，26 个工具）
agy mcp add --header "Authorization: Bearer $DATAWORK_SYSTEM_TOKEN" \
  datawork-system "$DATAWORK_ORIGIN/v1/mcp"

# 专用 Agent Bot MCP（/v1/mcp/agent，4 个工具，按需）
export DATAWORK_AGENT_BOT_TOKEN="dw_mcp_..."
agy mcp add --header "Authorization: Bearer $DATAWORK_AGENT_BOT_TOKEN" \
  datawork-agent-bot "$DATAWORK_ORIGIN/v1/mcp/agent"

agy mcp list
```

卸载与清理：

```sh
agy mcp remove datawork-system
agy mcp remove datawork-agent-bot
agy plugin uninstall datawork-agent
```

---

### 2.3 WorkBuddy

当前 WorkBuddy 需要分开安装 Skills 和配置 MCP。Skills 提供操作指引，连接器负责访问 DataWork。已有可用连接时，更新 Skills 不需要重建连接或撤销授权。

#### 第一步　单独安装四个 Skills

从仓库的 [skills 目录](./skills/) 分别导入 `datawork-auth-setup`、`datawork-knowledge`、`datawork-file-search` 和 `datawork-upload-ingest`。保留目录名和每个目录中的 `SKILL.md`。macOS 用户可将这四个目录放入 `~/.workbuddy-ai/skills/`。在 WorkBuddy 中检查四项是否已加载。更新时保留本地定制内容。

#### 第二步　添加自定义 MCP 连接器

先确认服务器地址和端口。打开 **连接器管理 → 右上角「自定义连接器」**，选择 Streamable HTTP，填写 DataWork「个人菜单 → Agent 插件与 MCP 接入」中显示的 System MCP URL。以下是使用 OAuth 的最小配置，请替换示例域名。

```json
{
  "mcpServers": {
    "datawork-system": {
      "type": "http",
      "url": "https://datawork.example.com/v1/mcp"
    }
  }
}
```

如通过 macOS 配置文件 `~/.workbuddy-ai/mcp.json` 接入，只合并 `mcpServers` 下的条目，保留其他连接。已有同名条目时先核对 URL，不同服务器使用不同名称。OAuth 无需手填 `Authorization`。自定义的 `_datawork_token_env` 字段不会注入令牌。切勿把明文凭据写进 JSON。

#### 第三步　信任、启用并授权

1. 在「自定义连接器」找到刚才添加的名称，核对服务器地址，按提示点击 **信任**。
2. **打开该连接器的启用开关**。如果已信任但开关关闭，当前会话仍可能看不到工具。
3. 点击 **连接 / 授权**，在浏览器登录 DataWork，选择企业并同意 OAuth 授权。若打开开关时已进入授权页，直接完成该流程。
4. 回到 WorkBuddy 确认连接器已启用、已连接。当前对话未刷新工具时，保留原会话并新开对话验证。无需强制退出客户端，也不要手改信任记录。

#### 第四步　验证读权限并定位故障

可直接向 WorkBuddy 发送以下请求。

> 请在选定的 DataWork 连接器调用 health_check，报告服务模式、各项写入能力及当前写权限。然后调用 list_knowledge_bases，限制返回 1 条。只做读取验证。

| 现象 | 下一步 |
| --- | --- |
| 没有连接器条目 | 检查当前用户配置、JSON 格式和名称，确认已加载。仅安装 Skills 不会创建连接器。 |
| 能看到条目，调用不到工具 | 核对信任状态、启用开关和当前对话的工具列表。 |
| 连接后仍返回 401 | 先确认目标地址，在该连接器完成 OAuth 或重新授权。首次未认证请求的 401 可用于启动 OAuth。 |
| 能调用健康检查，知识库为空或返回 403 | 空列表表示查询成功但无匹配结果。403 需检查当前企业、组织、库范围和操作权限。 |
| 能读但无法建库或上传 | 先查下方写入开关。重装 Skills、反复登录无法改变服务端配置。 |

### 2.4 Claude Code / Cursor / Qoder / 通用 Streamable HTTP 客户端

#### Claude Code CLI（一行注册）
```sh
claude mcp add --transport http datawork-system "$DATAWORK_ORIGIN/v1/mcp" \
  --header "Authorization: Bearer $DATAWORK_SYSTEM_TOKEN"
```

#### 通用 MCP 客户端 JSON 配置模板（Cursor / Qoder 等）
在客户端的 MCP 配置界面或配置文件（如 `~/.cursor/mcp.json`）中，选择 **Streamable HTTP** 类型并填入（请使用客户端支持的环境变量或密钥存储替换 `<dw_sys_...>`）：

```json
{
  "mcpServers": {
    "datawork-system": {
      "type": "http",
      "url": "https://datawork.example.com/v1/mcp",
      "headers": {
        "Authorization": "Bearer <dw_sys_...>"
      }
    },
    "datawork-agent-bot": {
      "type": "http",
      "url": "https://datawork.example.com/v1/mcp/agent",
      "headers": {
        "Authorization": "Bearer <dw_mcp_...>"
      }
    }
  }
}
```

> 也可将 `skills/datawork-knowledge/SKILL.md` 导入支持 Agent Skills 的客户端，以获得标准的检索、引用保留与防提示词注入约束。

---

## 3. 多服务器 / 独立租户实例接入指南（不同服务器如何处理）

当你需要连接**独立租户实例、私有化服务器、或同一台主机上不同端口的多个隔离环境**时，请严格按「**一服务器一隔离配置、一服务器一独立凭证**」原则处理，切勿混用不同服务器的 Token 或覆写同名 MCP Server：

| 服务器形态 | 实例地址示例（`DATAWORK_ORIGIN`） | `--auto-name` 自动派生名称 | 推荐环境变量 | 说明 |
| --- | --- | --- | --- | --- |
| 标准独立域名 | `https://tenant-a.example.com` | `datawork-tenant-a` | `DATAWORK_TENANT_A_TOKEN` | 默认 80/443 端口不带端口后缀 |
| **同主机不同端口的独立租户/试用服务器** | `http://host.example.com:44100`、`http://host.example.com:44101` | `datawork-host-44100`、`datawork-host-44101` | `DATAWORK_HOST_44100_TOKEN`、`DATAWORK_HOST_44101_TOKEN` | 自动拼接非默认端口，**同一主机多端口零冲突**；也可用 `--name datawork-<业务简称>` 指定更易记的别名 |
| 私有化 IP + 端口 | `http://192.168.1.50:44100` | `datawork-192-168-1-50-44100` | `DATAWORK_192_168_1_50_44100_TOKEN` | 建议配合 `--name datawork-corp` 使用业务语义名称 |

### 3.1 不同服务器的认证与凭证隔离规则
1. **使用 MCP OAuth 2.1 一键登录（最简单，推荐）**：
   - 每个服务器都有自己独立的 `/.well-known/oauth-protected-resource` 与 `/v1/mcp` 端点（例如 `http://host.example.com:44100/v1/mcp` 与 `https://tenant-b.example.com/v1/mcp`）。
   - 在客户端中分别添加不同名称的 MCP Server（如 `datawork-tenant-a`、`datawork-tenant-b`）并填入各自完整的 `<origin>/v1/mcp` 地址；首次连接时客户端会自动打开对应服务器的登录页并独立保存各自的 OAuth Token，互不串台。
2. **使用个人自助 Token / 管理员 Token（`dw_sys_...`）**：
   - **Token 严格绑定签发服务器**：访问哪台服务器，就必须登录**那台服务器本身**的 `/settings/plugins`（或由该服务器管理员在 `/admin/plugins`）签发 `dw_sys_...` Token。将 A 服务器的 Token 发给 B 服务器会直接返回 HTTP `401 unauthorized`。
   - **同时注册多台服务器示例（跨平台统一脚本）**：
     ```sh
     # 服务器 A（例如独立子域名）
     export DATAWORK_TENANT_A_TOKEN="dw_sys_..."
     node ./configure-datawork-mcp.mjs \
       --origin "https://tenant-a.example.com" \
       --auto-name --verify

     # 服务器 B（例如同主机非默认端口，显式起一个业务别名）
     export DATAWORK_HOST_44100_TOKEN="dw_sys_..."
     node ./configure-datawork-mcp.mjs \
       --origin "http://host.example.com:44100" \
       --name "datawork-tenant-b" \
       --token-env "DATAWORK_HOST_44100_TOKEN" \
       --verify
     ```
3. **同一对话中挂载多台服务器时的使用建议**：
   - 提问时明确指明要查询的目标服务器名称（如“请查 `datawork-tenant-b` 的知识库”），AI Agent 会先调用该服务器的 `health_check` 确认其运行模式（`full` 表示建库或入库至少一项开启，`readonly` 表示两项均关闭）与授权知识库列表，且不会把 A 服务器的 `knowledge_base_id` / `document_id` 混用于 B 服务器。

---

## 4. AI Agent 交互确认与多实例配置

### 先确认服务器

首次接入、切换服务器、OAuth 登录或重新授权（含收到 `401` 后重试）时，Agent 必须先按 [datawork-auth-setup](./skills/datawork-auth-setup/SKILL.md) 询问用户。已登录且目标明确的日常读写可沿用当前会话。

- 从本地 MCP 配置、`DATAWORK_ORIGIN` 和本次请求提取候选地址，展示名称、协议、主机和非默认端口。使用 HTTP 时提示凭据和数据会以明文传输。不要展示密钥或完整配置。
- 即使只有一个候选或用户在最初的请求中给了地址，也要展示地址并等待明确选择。允许输入新地址或取消。没有候选时先询问地址，收到新地址后回显确认。
- 确认前不得发起探活、OAuth 发现、MCP 调用、注册或浏览器登录。用户取消、答复不明确或无法交互时停止。目标变化时重新确认。

> 要连接哪台 DataWork 服务器并启动 OAuth 登录？请选择 datawork-team（https://team.example.com:44100）、输入其他地址或取消。

### 确认后接入

如果切换到已有有效会话的服务器，直接进行第 4 步。

1. **前置探活（区分 System MCP 与 Agent Bot MCP）**：
   - 先请求 `GET <DATAWORK_ORIGIN>/v1/health/ready`：
     - 接入 System MCP（`dw_sys_...` / `dw_oat_...`）时，优先检查 `mcp_enabled === true`（兼容旧版服务端未返回 `mcp_enabled` 时回退检查 `api_enabled === true`）；若为 `false`，直接告知用户该实例尚未开启 `RAG_MCP_ENABLED=true`。
     - 接入 Agent Bot MCP（`dw_mcp_...`）时，`/v1/mcp/agent` 独立于 `RAG_TRUSTED_API_ENABLED`，仅需确认目标地址可达（非网络错误/5xx）即可继续注册并通过 `health_check` 验证。
2. **按 Token 前缀自动路由端点**（切勿将 Token 明文写入本仓库、`mcp.json`、Skill、提示词或 Git 历史）：
   - 使用 OAuth 时，先检查 `/.well-known/oauth-protected-resource`。发现成功后，Codex 新增连接可执行 `codex mcp add <未占用的名称> --url "<DATAWORK_ORIGIN>/v1/mcp"`，该命令可能立即发起登录。已有同地址的 OAuth 配置且未登录时，执行 `codex mcp login <名称>`。登录成功后直接进行第 4 步。
   - `dw_sys_...` / `dw_oat_...` → System MCP：`POST <DATAWORK_ORIGIN>/v1/mcp`（26 个工具）
   - `dw_mcp_...` → Agent Bot MCP：`POST <DATAWORK_ORIGIN>/v1/mcp/agent`（4 个工具）
   - **安全存储说明**：Codex 使用 `--bearer-token-env-var` 仅写入环境变量名，不落盘明文；`agy mcp add` 与 `claude mcp add` 在注册时会由当前 Shell 将 `--header "Authorization: Bearer $TOKEN"` 写入客户端本机配置，请确保只在本机受信任目录使用，切勿外泄客户端配置文件或终端历史。
3. **多实例防冲突自动命名（支持不同域名与同主机不同端口）**：
   - 使用 Token 时可运行跨平台脚本 `node ./configure-datawork-mcp.mjs --origin "$DATAWORK_ORIGIN" --auto-name --verify --json`（支持 `codex` / `agy` / `claude` / `json` 与 Windows/macOS/Linux）；
   - 单实例可使用默认名称 `datawork-system`（或 `datawork-agent-bot`）；
   - 当本机已存在同名配置，或需要同时接入多台独立试用机/私有化实例时，取 `DATAWORK_ORIGIN` 主机名首段（小写字母/数字/连字符；若含非默认端口则自动追加 `-<port>`）作为 `<slug>`：
     - System MCP：`datawork-<slug>` + 环境变量 `DATAWORK_<SLUG>_TOKEN`
     - Agent Bot MCP：`datawork-<slug>-bot` + 环境变量 `DATAWORK_<SLUG>_BOT_TOKEN`
   - 如用户给出了明确业务名称，可通过 `--name datawork-<alias>` 覆盖默认派生名；Codex 客户端亦可执行 `./configure-codex-system-mcp.sh --auto-name` 自动完成端点识别与隔离命名，绝不覆盖已有配置。
4. **登录后验证连接和读取权限**：
   - 在选定的服务器上调用 `health_check`。System MCP 有读取权限时，继续调用 `list_knowledge_bases(status="active", limit=1)`，区分空列表和权限错误。检查以下字段。
     - `mode`：`'full'`（建库、入库至少一项开启）或 `'readonly'`（只读模式）；
     - `capabilities`：`{ read: true, provision, ingestion, batch_ingest, data_source_sync }`；
     - `instance_version`：服务端运行版本号；
     - `scope`：当前用户授权企业、权限数量与可见知识库数量。
   - 根据 `health_check.capabilities` 提前规划只读检索或建库/入库动作，避免在只读实例上盲目调用写工具触发 `503 service_unavailable`；如某项写能力为 `false`，直接向用户说明当前实例运行模式即可。

---

## 5. 一分钟验证（Quick Verify）

### 5.1 在 Agent 对话中直接首测
配置完成后，重启或新开会话，向 Agent 发送：

> **“请先调用 `health_check` 检查当前 DataWork 实例的连接状态与读写能力（`mode` / `capabilities`），再列出我有权限访问的知识库，并帮我检索一下最新核心文档。”**

**预期效果**：
1. Agent 自动调用 `health_check`，汇报实例运行模式（`full` / `readonly`）、能力矩阵（`capabilities`）、版本号与当前用户授权范围；
2. Agent 调用 `list_knowledge_bases` 列出当前账号可见的知识库；
3. Agent 调用 `retrieve` 返回带准确来源文件与页码/切片引用的回答（支持按页追问如“第 23 页”；需要查看原件时会调用 `get_document_source`）。

### 5.2 命令行 `curl` 连通性自检
```sh
curl -sS "$DATAWORK_ORIGIN/v1/mcp" \
  -H "Authorization: Bearer $DATAWORK_SYSTEM_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"health_check","arguments":{}}}'
```

---

### 5.3 建库与文件上传排查

用已授权的 System MCP 调用 `health_check`。工具列表只说明服务支持哪些操作。即使 `mode=full`，也可能只开启建库或只开启入库。请按操作逐项核对。

| 操作 | 服务端必需开关（值为 `true`） | 当前用户权限 |
| --- | --- | --- |
| 创建知识库 | `RAG_PROVISION_ENABLED` | `knowledge_base.create`，目标组织可管理 |
| 暂存本地文件，取得 `upload_ref` | `RAG_TRUSTED_API_ENABLED`、`RAG_INGESTION_ENABLED` | `document.write`，目标库可写 |
| MCP 单文件入库（如 PDF、DOCX） | `RAG_INGESTION_ENABLED` | `document.write` |
| MCP 批量入库，或单个 XLSX、HTML、HTM、JSON、JSONL | 入库开关（`RAG_FILE_INGEST_EXPANSION_ENABLED` 与 `RAG_PUBLIC_MCP_FILE_INGEST_ENABLED` 自 Pre-GA 起**默认开启**，仅当运维显式设为 `false` 熔断时关闭） | `document.write` |
| 发布已就绪版本 | `RAG_INGESTION_ENABLED` | `document.publish` |

- 新版服务会返回 `write_diagnostics.disabled_flags`（未开启的配置名）和 `scope.write_permissions`（当前账号拥有的建库、写文档、发布权限）。只看当前操作所需的项。旧版缺少这两个字段时，按 `capabilities.provision / ingestion / batch_ingest` 和管理员配置核对，不能从 `permissions_count` 推断具体权限。
- 上传本地文件需要客户端能安全地发送带授权的 multipart 请求。先向同一实例的 `POST /v1/knowledge-bases/{id}/uploads` 提交文件，再在 15 分钟内以同一身份向同一库调用 `upload_document` 或 `upload_documents_batch`。普通 MCP 工具调用无法直接读取本机路径。若 WorkBuddy 只能调用 MCP 工具，请用 DataWork 网页上传，或由支持安全暂存的客户端完成流程。不要从客户端取出 OAuth 凭据或在对话中粘贴令牌。
- 创建或上传已受理但任务一直排队时，检查 `rag-api` 配置组和对应的 `provision-worker`、`ingestion-worker`，以及 Worker 授权模式。网页端上传使用独立入口。请在部署配置源修改开关，重新部署并复查实际能力。
- 管理员可先用 `health_check` 和 `list_knowledge_bases` 做无写入验收。仅在明确获准的测试库执行实际上传，通过 `get_job` 检查处理状态。版本进入 `ready` 后按用户要求发布。详见 [MCP 工具与权限](./docs/mcp-tools.md)。

## 6. 常见问题与错误码排查

| HTTP / 工具错误码 | 常见原因 | 解决方案 |
| --- | --- | --- |
| `400 invalid_context`（`/v1/mcp`） | 缺少 `dw_sys_` Token、环境变量未对客户端生效，或误将 `dw_mcp_` 发给了 `/v1/mcp` | 确认 `Authorization: Bearer dw_sys_...` 且环境变量已持久化到 Shell / 密钥管理 |
| `401 unauthorized` | Token 已过期/被吊销/格式错误、账号已停用，或误将 `dw_sys_` 发给了 `/v1/mcp/agent` | 联系管理员签发匹配端点的新 Token 并检查用户状态 |
| `403 forbidden`（`/v1/mcp/agent`） | 连接器未开启 `mcp-enabled`，或绑定的 `qa_agent` 场景未发布 | 在 `/admin/connectors` 开启开关并在 `/admin/scenarios` 确认已发布 |
| `403 scope_violation` / `permission_denied` | 缺少目标知识库读/写权限或受知识库 `download_policy` 限制 | 联系管理员在 `/admin/users` 调整组织与知识库权限 |
| `405 Method Not Allowed` | 向 MCP 端点发送了 `GET` 或 `DELETE` 请求 | 确认客户端使用 Streamable HTTP `POST`，并携带 `Accept: application/json, text/event-stream` |
| `409 conflict`（同步工具） | 外部数据源连接已暂停、失效或凭证过期 | 在 `/admin/connectors` 重新验证或轮换连接器凭证 |
| `503 service_unavailable`（写操作工具） | 当前环境以只读模式运行（未开启建库/写入功能） | 只读演示环境属预期行为；如需写操作，请联系管理员开启服务端写入能力 |

---

## 7. 安全边界与更多文档

- **凭证严格隔离**：切勿混用用户级 `dw_sys_...` Token 与 Bot 级 `dw_mcp_...` 凭证。
- **Agent Plugins 1.0.0 规范边界**：Agent Plugins 1.0.0 将 `mcp.json` 中的 headers 视为静态数据且禁止环境变量展开，因此本包刻意保持 `mcp.json` 中 `mcpServers: {}` 为空，由宿主客户端安全管理鉴权信息。
- **传输安全**：生产环境必须使用 **HTTPS**；如管理员在受控试用/演示环境提供了 HTTP 地址，请显式设置 `DATAWORK_ORIGIN`，仅使用短期 Token 并在测试结束后立即吊销。
- **详细参考文档**：
  - [MCP 工具参考手册（`docs/mcp-tools.md`）](./docs/mcp-tools.md) — **34 个** System MCP 工具与 **4 个** Agent Bot MCP 工具的完整参数、权限与错误码说明。
  - [dw CLI 使用指南（`docs/dw.md`）](./docs/dw.md) — 纯 CLI 独立管理、目录同步、大文件 `--wait-timeout`（默认 `600s`）与插件控制面完整命令参考。
  - [Public REST API 快速参考（`docs/public-api.md`）](./docs/public-api.md) — 自动化入库、检索、任务轮询与大文件原件下载（> 10 MiB）接口说明。
  - [版本变更记录（`CHANGELOG.md`）](./CHANGELOG.md) — 随 DataWork 主版本同步的发布记录。
- **开源协议**：基于 [Apache License 2.0](./LICENSE) 分发。
- **技术支持**：环境地址、Token 签发与权限问题请联系您的 DataWork 企业管理员。

### System Admin API 与 CLI

零依赖 `dw.mjs` 通过受控配置 API 管理 Profile、管线和词表，支持已发布文件回填、目录批量入库及原件流式下载。将 `DATAWORK_ORIGIN` 与 `DATAWORK_SYSTEM_TOKEN` 配置为环境变量，令牌不会写入文件。

```sh
node dw.mjs profile export --kb <knowledge-base-id> -o profile.yaml
node dw.mjs profile apply --kb <knowledge-base-id> -f profile.yaml --dry-run
node dw.mjs profile backfill --kb <knowledge-base-id> --document-id <document-uuid>
node dw.mjs pipeline export --kb <knowledge-base-id> -o pipeline.yaml
node dw.mjs pipeline apply --kb <knowledge-base-id> -f pipeline.yaml --dry-run
node dw.mjs download <knowledge-base-id> <document-id> <version-id> -o source.bin
```

写操作复用现有用户、企业和知识库授权，以及配置乐观锁。CLI 提供配置预览，正式写入时再次提交当前 revision。

### DataWork Plugin UAT（只读与全套读写双模式）

仓库提供 `scripts/uat-datawork-agent-plugin.mjs`（样例环境变量见 `.env.uat.example`）可重复验收真实 System MCP 与 `dw` CLI 链路：

- **只读模式（`--mode readonly`，默认）**：适合只读实例，使用短期只读 Token 校验健康/能力、工具发现、授权库、文件搜索与分页续接、L0/L1/L2 渐进阅读、版本链、关联关系、版本固定证据和 MCP 原件 SHA-256；未执行的写能力逐项标记 `NOT_RUN`：
  ```sh
  node scripts/uat-datawork-agent-plugin.mjs --mode readonly --json-out /tmp/datawork-plugin-uat-ro.json
  ```
- **全套读写模式（`--mode full`）**：面向隔离验收实例，自动创建随机临时知识库与 1 天期用户 Token，完整串联单文件/批量暂存上传、目录同步全分支（预检、同根幂等、移动、模糊改名确认、双根隔离、中断恢复）、元数据编辑、重处理/发布/回滚、受控归档与未发布草稿删除、分页导出、REST/MCP 双通道下载校验、撤权即时 `401` 与 `finally` 清理核验：
  ```sh
  node scripts/uat-datawork-agent-plugin.mjs --mode full --json-out /tmp/datawork-plugin-uat-full.json
  ```

缺少必需配置输出 `BLOCKED` 并退出 `2`。服务、内容或清理检查失败输出 `FAIL` 并退出 `1`。全部通过输出 `PASS` 并退出 `0`。报告记录服务器版本、插件版本、客户端名称/版本、未测试客户端清单和 Git SHA，不含 Token 或密码。

### 版本检查与更新

查询当前实例的推荐版本与最低兼容版本：

```sh
node configure-datawork-mcp.mjs --check-update --origin "$DATAWORK_ORIGIN" --json
```

升级前先检查实例版本、变更摘要和兼容状态，再由用户显式确认：

```sh
node configure-datawork-mcp.mjs --update --yes --origin "$DATAWORK_ORIGIN" --source instance
node configure-datawork-mcp.mjs --rollback
```

内网 `instance` 来源只请求当前 DataWork 实例。更新器校验 SHA-256、归档路径和必需 Skill，并在替换插件目录前保留上一版备份。现有 MCP 配置与令牌保存在插件目录之外，不会被更新流程读取或改写。
