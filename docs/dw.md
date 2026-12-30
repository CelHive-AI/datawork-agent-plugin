# dw 目录导入与检索诊断

使用 Node.js 24.6 或以上版本。在插件目录执行 `node dw.mjs --help`。macOS 和 Linux 可将 `dw.mjs` 链接为 PATH 中的 `dw`，Windows 可用 `node dw.mjs` 替代下面的 `dw`。

## 认证

设置 `DATAWORK_ORIGIN` 和 `DATAWORK_SYSTEM_TOKEN`，使用系统插件令牌或 OAuth 访问令牌。令牌从环境变量或密钥管理器注入，请勿写进命令行、仓库、元数据或状态文件。仅本机回环地址支持明文 HTTP。

```sh
export DATAWORK_ORIGIN=https://datawork.example.com
dw auth status
dw kb list --include-fields --json
dw kb create "采购合同库" --org general --description "UAT" --watch
dw kb create "财务台账库" --org general --type data --watch
dw kb create "NAS 零拷贝档案库" --org general --type custom --storage-policy external_reference --watch
dw auth login --oauth
dw kb list --oauth
```

> **纯 CLI（`dw`）独立模式**：在具备命令行执行能力的宿主（Claude Code、Codex、Antigravity、GIAWork、CI/CD）中，只需配置 `DATAWORK_ORIGIN` 与 `DATAWORK_SYSTEM_TOKEN`（或 `--oauth`），即可通过 `dw` 一站式完成建库、数据源连接与 Edge Token 配置、数据表 SQL 查询、多模态资产预览/寻址、文件上传治理与检索，**无需同时挂载 MCP Server**。MCP 端点仍完整保留，供无 Shell 的对话宿主使用。

`--oauth` 在当前命令启动一次浏览器授权，按终端给出的链接登录。进程退出后凭据失效于本地，后续命令需再次授权或使用环境变量。多实例可指定 `--profile demo`，对应 `DATAWORK_DEMO_ORIGIN` 和 `DATAWORK_DEMO_TOKEN`。

## 本地目录

```sh
dw ingest ./contracts --kb "$KB" --mount-path /采购 --tag area=华东 --description "采购合同" --dry-run
dw ingest ./contracts --kb "$KB" --mount-path /采购 --tag area=华东 --concurrency 4
dw ingest ./contracts --kb "$KB" --pipeline "$PIPELINE_ID"
dw ingest ./contracts --kb "$KB" --mount-path /采购 --tag area=华东 --resume
dw ingest ./contracts --kb "$KB" --mount-path /采购 --tag area=华东 --mode sync
```

`--dry-run` 只提交清单预检。一次性入库继续按目标保存批次记录。`--mode sync` 将同步状态写入 `.dw-ingest-state/index.json`，其中有目标实例、知识库、挂载路径、SHA-256、文件状态和远端版本。同步根 ID 随目录保存在 `root.json`。两个文件均不保存令牌和原件。同一文件夹用本地锁约束并行同步，每页处理完毕后原子更新索引。上传前复核 SHA-256。中断后以同一目标加 `--resume` 重跑，服务端预检会核对已受理的文件。

同一文件在本地改名或移动时，可用文件系统身份识别。内容 Hash 相同但文件系统身份不明确时，命令返回 `needs_confirmation`。确认属于同一文件后，用 `--confirm-rename "旧相对路径=>新相对路径"` 指定变更。迁移同步根应在停止旧目录同步后使用 `--adopt-root`。源端移除的文件列在 `removed` 中，远端原件和历史版本继续保留。

服务端仍保存 MinIO 原件，用于解析、重试、版本和授权下载。相同 Hash 且资源身份一致的重复运行复用已有版本；若本地原件继续保留，MinIO 原件空间约等于成功入库的本地原件总量，解析资产及版本历史另计。同步通过显式命令扫描，本版本不驻留监听本地文件事件。

每批预检 50 个文件，默认并发 4，上限 16。标签或字段单独变化时只提交元数据。

用 `.dwmeta.yaml` 设置目录规则。忽略隐藏文件、符号链接和不支持的扩展名。仅使用缩进映射、列表、单行标量、行内数组或 JSON 子集，复杂 YAML 标签、锚点与多行块不受支持。通配符相对当前规则文件所在目录。下级目录覆盖同名默认值，再依次应用命中的路径规则、Markdown 文件开头两个 `---` 之间的 Frontmatter、命令行参数。词表与字段须先在目标组织、知识库配置。

```yaml
tags:
  area: 华东
fields:
  department: 采购部
ignore:
  - draft/**
  - "**/*.private.md"
path_rules:
  - pattern: "2026/**/*.md"
    tags:
      year: "2026"
    description: 2026 年度采购资料
```

## 查看、重试和发布

```sh
dw batch status "$BATCH" --dir ./contracts --watch
dw batch retry "$BATCH" --dir ./contracts --failed-only
dw batch publish "$BATCH" --dir ./contracts --ready-only --confirm --reason "采购负责人已验收"
```

重试只处理服务端标记为可重试的失败任务。接收前失败的文件通过 `ingest --resume` 重传。发布仅针对当前最新、已就绪版本，并校验预期在线版本。重试和发布支持 `--dry-run`。命令执行失败返回码为 1，部分上传失败为 2，成功为 0。

## 配置迁移

```sh
dw vocab export --kb "$KB" [--scope all|knowledge_base|organization] -o vocab.json
dw vocab apply --profile demo --kb "$DEST" -f vocab.json [--scope knowledge_base|organization] --dry-run
dw vocab apply --profile demo --kb "$DEST" -f vocab.json [--scope knowledge_base|organization]
dw vocab bind "$ORG_VOCAB_ID" --kb "$DEST"
dw vocab clone "$SRC_VOCAB_ID" --kb "$DEST" --code doc_type --name "项目资料类型"
dw vocab confirm "$KB_VOCAB_ID" --kb "$DEST" --scope knowledge_base --strict-mode true --confirm
dw vocab resolve-oov "$KB_VOCAB_ID" --kb "$DEST" --raw "PET-CT" --action promote --scope-note "脑部正电子显像" --confirm
dw profile export --kb "$KB" -o profile.json
dw profile apply --profile demo --kb "$DEST" -f profile.json
```

## 异步编目策略、近似范例检索、待审队列与 HITL 交互确认

服务端与外部 Agent 共用同一份 `datawork-async-catalog` Skill：
- **手动网页上传（`source_system=web`）**：服务端异步 Worker 按同一份 Skill 自动执行编目。
- **CLI / MCP / 外部连接器上传（非 `web`）**：默认保持 `pending`，由外部 Agent 通过 `dw catalog pending` 拉取待编目文件，调用 `dw catalog exemplars` 检索库内已确认（`manual_locked` 优先）的近似路径/命名范例后，再用 `dw catalog apply` 回写建议。

支持默认非交互（两段式 `--dry-run` → `--confirm`，适合 Agent 与 CI）以及可选 `--interactive` 终端逐条 HITL 确认（`[a]pprove / [e]dit / [r]eject / [s]kip`）：

```sh
# 1) 配置知识库双路径、逻辑重命名与异步编目策略
dw catalog policy "$KB" --virtual-path-policy auto_organize --title-policy opaque_only \
  --catalog-auto true --enforce-quality-gate false --confidence-threshold 0.85

# 1b) 外部 Agent 拉取待编目文件与近似路径/命名范例（与服务端 Web 上传共用同一套范例检索与 Skill）
dw catalog pending "$KB" --source mcp --limit 30
dw catalog exemplars "$KB" --name "IMG_8492.jpg" --path "/微信转发/P001_脑电图" --limit 5

# 2) 查看异步编目待审队列（或加 --interactive 逐条交互审批虚拟路径、逻辑标题与 OOV 新词）
dw catalog review "$KB" --limit 50
dw catalog review "$KB" --interactive

# 3) 非交互审批、回滚与人工纠偏学习别名
dw catalog approve "$KB" "$DOC_ID" --path /癫痫队列/P003/2024-11_复诊 --title "2024-11-05_P003_血药浓度监测报告.pdf" \
  --learn-alias "$VOCAB_ID:$TERM_ID:AED-Level" --confirm
dw catalog reject "$KB" "$DOC_ID" --confirm
dw catalog rollback "$KB" "$DOC_ID" --confirm

# 4) 跨文件疑似改版 / 近重复候选查看（支持 --scan 按需全库扫描）与 HITL 确认（可一键建立 supersedes / revision 关联）
dw doc duplicates "$KB" --status pending_review --scan
dw doc duplicates "$KB" --scan --interactive
dw doc duplicate-resolve "$KB" "$CANDIDATE_ID" --decision confirm --link-kind supersedes --note "新版替代旧版" --confirm
```

先按组织词表 code 合并标准词与别名，再用目标组织的词表 ID 绑定 Profile。Profile 写入前读取目标修订号，并发变化时返回 409。写入要求实时的目标库管理权限、document.write 和服务端入库开关。

## 单文件上传、文档生命周期与任务控制

MCP 协议不直接承载本地文件字节和大文件下载，`dw` CLI 提供完整的文件级闭环命令：

```sh
# 1) 暂存单文件获取 upload_ref（可直接传给 MCP upload_document / upload_documents_batch）
dw file stage ./contract.pdf --kb "$KB"

# 2) 单文件或批量（最多 10 份）经 stage -> MCP 上传，并可选等待就绪后显式发布
#    --wait 默认等待超时 600 秒，大 PDF 可用 --wait-timeout <10..3600> 或环境变量 DATAWORK_WAIT_TIMEOUT_SECONDS 调整
dw file upload ./contract.pdf --kb "$KB" --path /采购 --tag area=华东 --description "采购合同" \
  --wait --wait-timeout 900 --publish --confirm --reason "单文件入库验收"
dw file upload ./a.md ./b.md --kb "$KB" --wait --publish --confirm --reason "批量入库验收"

# 3) 独立任务与远端批次控制
dw job status "$JOB_ID" --watch
dw job retry "$JOB_ID"
dw job cancel "$JOB_ID"
dw batch remote "$KB" "$BATCH_ID" --watch

# 4) 文档查看、L1/L2 渐进阅读、关联关系与跨版本证据对比
dw doc get "$KB" "$DOC_ID"
dw doc versions "$KB" "$DOC_ID"
dw doc outline "$KB" "$DOC_ID" --version "$VER_ID"
dw doc read "$KB" "$DOC_ID" "$VER_ID" --pages 1-3 --max-chars 8000
dw doc relations "$KB" "$DOC_ID" --version "$VER_ID"
dw doc link "$KB" "$DOC_ID" "$TARGET_DOC_ID" --kind supplement --note "补充协议"
dw doc unlink "$KB" "$DOC_ID" "$RELATION_ID"
dw evidence "付款条件" --version-id "$VER_1" --version-id "$VER_2"

# 4b) 只读固定版本集合与 Profile 抽取状态诊断
dw set create "2025-2026年报复核集" --version-id "$VER_1" --version-id "$VER_2"
dw set list --limit 20
dw set get "$SET_ID"
dw set delete "$SET_ID" --confirm
dw profile status --kb "$KB" --document-id "$DOC_ID"

# 5) 文档元数据编辑、批量路径/标签迁移（含 Dry-run 与回滚）、发布、重处理、回滚、归档与受控删除
dw doc metadata "$KB" "$DOC_ID" --path /归档 --tag area=华东 --description "修订摘要"
dw doc bulk-metadata --kb "$KB" --from-path /采购/华东 --to-path /供应链/华东大区 --add-tag area=华东 --dry-run
dw doc bulk-metadata --kb "$KB" --from-path /采购/华东 --to-path /供应链/华东大区 --rollback-file ./rollback.json --confirm
dw doc bulk-metadata --kb "$KB" --rollback-file ./rollback.json --confirm
dw doc publish "$KB" "$DOC_ID" "$VER_ID" --confirm --reason "确认上线" --expected-current none
dw doc reprocess "$KB" "$DOC_ID" "$VER_ID" --confirm --reason "重新解析" --watch
dw doc rollback "$KB" "$DOC_ID" "$OLD_VER_ID" --confirm --reason "回滚至上一版" --expected-current "$CUR_VER_ID"
dw doc archive "$KB" "$DOC_ID" --confirm --reason "下线归档" --expected-current "$CUR_VER_ID"
dw doc delete "$KB" "$DOC_ID" "$DRAFT_VER_ID" --confirm --reason "清理未发布草稿"

# 6) 原件下载与 SHA-256 校验（默认 REST 流式不限大小；--via mcp 走 ≤10 MiB 内联资源）
dw download "$KB" "$DOC_ID" "$VER_ID" -o ./original.bin
dw download "$KB" "$DOC_ID" "$VER_ID" -o ./original-mcp.bin --via mcp
```

## 数据源连接与 Edge Device Token 管理（纯 CLI）

`dw source` 通过鉴权 REST API（`/v1/data-sources/*`）管理所有连接器与边缘设备凭证，并强制执行库级 `storage_policy` 隔离：
- **零明文密钥规则**：严禁在命令行传入 `--secret`，所有凭据只能通过 `--secret-env key=ENV_VAR`（仅传环境变量名）或 `--secret-file <path>`（本地 JSON 文件）注入，防止密钥进入 Shell 历史或 Agent 上下文。

```sh
# 1) 查看支持的连接器类型（含 server_pull 与 edge_push）
dw source catalog

# 2) 绑定 NAS / 边缘只读零拷贝档案库（目标库须为 storage_policy=external_reference）
dw source create --name "Studio NAS" --type nas_smb --kb "$ARCHIVE_KB" \
  --storage-pool pool_studio_nas_a --mount-path /footage \
  --config '{"uriPrefix":"smb://nas01.local/Projects"}'

# 3) 签发 / 查看 / 吊销 dw-edge 边缘设备 Token（明文仅签发时返回一次）
dw source edge-token create "$CONN_ID" --name "mac-studio-01" --expires-days 90
dw source edge-token list "$CONN_ID"
dw source edge-token revoke "$CONN_ID" "$TOKEN_ID"

# 4) 绑定对象存储 / 外部同步库（通过环境变量注入密钥，绝不传明文）
export S3_AK="..." S3_SK="..."
dw source create --name "Archive S3" --type s3_compatible --kb "$ARCHIVE_KB" \
  --storage-mode external_reference --storage-pool pool_s3_a \
  --config '{"endpoint":"https://s3.example.com","bucket":"archive","region":"us-east-1"}' \
  --secret-env accessKeyId=S3_AK --secret-env secretAccessKey=S3_SK

# 5) 连通性核验、查看、更新、浏览远端目录、触发同步与删除
dw source verify "$CONN_ID"
dw source list --kb "$ARCHIVE_KB"
dw source get "$CONN_ID"
dw source browse "$CONN_ID" --prefix /docs
dw source resources "$CONN_ID" --mode synced
dw source update "$CONN_ID" --status paused
dw source sync "$CONN_ID" --kb "$SYNC_KB" --mode incremental
dw source job "$SYNC_JOB_ID"
dw source delete "$CONN_ID" --confirm
```

## 中台插件配置、知识库设置与 FAQ 管理（纯 CLI）

`dw plugin` 仅覆盖中台**插件配置控制面**（安装/启停/回滚、平台与企业级权限/模型/作用域绑定、DataDoctor 探活与 Semantica 组织开关），不含各插件自身的业务执行流；每项操作均实时按当前 Token 用户的平台管理员或企业管理员角色鉴权。

```sh
# 1) 只读发现组织与可用模型（脱敏，绝不返回 API Key）
dw org list
dw model list [--capability chat]

# 2) 插件列表、详情、平台级生命周期与配置（需平台管理员）
dw plugin list
dw plugin get jev-evaluation
dw plugin install jev-evaluation
dw plugin enable jev-evaluation
dw plugin config jev-evaluation --mode enforce --evidence-gate true --citation-check true
dw plugin disable jev-evaluation --confirm

# 3) 企业级与作用域级启停（需企业管理员）
dw plugin tenant enable ontology-builder
dw plugin scope enable ontology-builder --scope-type organization --scope-id general
dw plugin chart get
dw plugin chart set-tenant --intent-model none --allow-fallback true --min-group-size 5
dw plugin datadoctor status --probe
dw plugin semantica status --org general
dw plugin semantica enable --org general

# 4) 知识库详情、更新、入库/版本设置与删除
dw kb get "$KB"
dw kb update "$KB" --name "新名称" --download-policy deny_members
dw kb settings get "$KB"
dw kb settings set "$KB" --auto-publish false --vlm-recognition true
dw kb delete "$KB" --confirm

# 5) FAQ 问答库管理
dw faq list --org general
dw faq add --org general --question "报销周期是多久？" --answer "提交审批后 5 个工作日内打款。" --alias "什么时候打款"
dw faq update "$FAQ_ID" --action publish
dw faq delete "$FAQ_ID" --confirm
```

## 多模态资产快照、按需寻址与数据表查询（纯 CLI）

```sh
# 1) 音视频时间码检索与按时间码区间精读字幕
dw asset media "关键镜头" --kb "$ARCHIVE_KB" --media-kind video --limit 5
dw doc read "$ARCHIVE_KB" "$DOC_ID" "$VER_ID" --timecode 0-15000

# 2) 查看 Layer 2A/2B 快照清单与下载封面/雪碧图（ACL 校验）
dw asset preview "$ARCHIVE_KB" "$DOC_ID" "$VER_ID" --artifact manifest
dw asset preview "$ARCHIVE_KB" "$DOC_ID" "$VER_ID" --artifact cover -o ./cover.jpg

# 3) 原子化按需寻址（managed_blob 返回下载端点，s3 返回短时预签名 URL，NAS 返回逻辑挂载指针）
dw asset access "$ARCHIVE_KB" "$DOC_ID" "$VER_ID" --ttl 300

# 4) 数据知识库列举与只读 SQL / 聚合分析
dw data tables --kb "$DATA_KB"
dw data query --kb "$DATA_KB" --table t1="$VER_ID" \
  --sql "SELECT department, SUM(amount) AS total FROM t1 GROUP BY department ORDER BY total DESC"
```

`dw doc archive` 将目标版本转为 `archived` 并写入版本事件与审计日志（立即退出检索但保留不可变历史，必要时可通过 `dw doc rollback` 恢复）。`dw doc delete` 仅限企业/平台管理员对未发布、未归档且通过删除预检的版本发起持久化删除任务。

## 检索

```sh
dw tree --kb "$KB" --path /采购
dw search "年度合同" --kb "$KB" --tag area=华东
dw search "年度合同" --kb "$KB" --limit 10 --json
dw search "年度合同" --kb "$KB" --cursor "$NEXT_CURSOR" --include-field contract_amount
dw search "年度合同" --kb "$KB" --all --format jsonl -o contracts.jsonl
dw search "年度合同" --kb "$KB" --all --format csv -o contracts.csv
dw retrieve "付款节点" --kb "$KB" --path /采购 --tag area=华东 --filter 'amount:gte:10000' --explain --document "$DOC"
```

`dw search` 默认返回 20 条。用 `--limit` 设置每页 1–100 条，`--cursor` 续接下一页，`--all` 由 CLI 自动遍历。结果包含匹配总数、返回数量、页数、是否还有下一页及续接游标。`--include-field` 可重复指定目标知识库已声明的自定义字段。`--format` 支持 JSON、JSONL 和 CSV，`-o` 将结果写入新文件且不会覆盖已有文件。CSV 会对公式前缀进行转义。加 `--json` 使用紧凑 JSON 输出。

`--filter` 可重复，支持 `字段:操作符:值` 和完整 JSON 条件对象。数组用 JSON，例如 `amount:between:[100,200]`。诊断需管理权限，展示过滤计数、各路分数和指定文档未命中原因。`dw retrieve` 继续使用 MCP 的内容检索能力。
