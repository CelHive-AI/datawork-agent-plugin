# dw 目录导入与检索诊断

使用 Node.js 24.6 或以上版本。在插件目录执行 `node dw.mjs --help`。macOS 和 Linux 可将 `dw.mjs` 链接为 PATH 中的 `dw`，Windows 可用 `node dw.mjs` 替代下面的 `dw`。

## 认证

设置 `DATAWORK_ORIGIN` 和 `DATAWORK_SYSTEM_TOKEN`，使用系统插件令牌或 OAuth 访问令牌。令牌从环境变量或密钥管理器注入，请勿写进命令行、仓库、元数据或状态文件。仅本机回环地址支持明文 HTTP。

```sh
export DATAWORK_ORIGIN=https://datawork.example.com
dw auth status
dw kb list --include-fields --json
dw kb create "采购合同库" --org general --description "UAT" --watch
dw auth login --oauth
dw kb list --oauth
```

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
dw vocab export --kb "$KB" -o vocab.json
dw profile export --kb "$KB" -o profile.json
dw vocab apply --profile demo --kb "$DEST" -f vocab.json --dry-run
dw vocab apply --profile demo --kb "$DEST" -f vocab.json
dw profile apply --profile demo --kb "$DEST" -f profile.json
```

先按组织词表 code 合并标准词与别名，再用目标组织的词表 ID 绑定 Profile。Profile 写入前读取目标修订号，并发变化时返回 409。写入要求实时的目标库管理权限、document.write 和服务端入库开关。

## 单文件上传、文档生命周期与任务控制

MCP 协议不直接承载本地文件字节和大文件下载，`dw` CLI 提供完整的文件级闭环命令：

```sh
# 1) 暂存单文件获取 upload_ref（可直接传给 MCP upload_document / upload_documents_batch）
dw file stage ./contract.pdf --kb "$KB"

# 2) 单文件或批量（最多 10 份）经 stage -> MCP 上传，并可选等待就绪后显式发布
dw file upload ./contract.pdf --kb "$KB" --path /采购 --tag area=华东 --description "采购合同" \
  --wait --publish --confirm --reason "单文件入库验收"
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

## 业务数据的本地检查和选择

以下两个命令独立运行，不登录、不发起上传。输入为最多 10000 行、16 MiB 的 JSON 对象数组。

```sh
node dw.mjs records inspect input.json --key code
node dw.mjs records select input.json --key code --include-field code --include-field name --confirm -o selected.json
```

检查结果提供字段、缺失数、类型冲突和重复键的行号。业务键可选。选择时拒绝重复或缺失的业务键、敏感列名、混合类型、嵌套值和已有输出文件。未提供的普通字段补 null。字段名检测无法替代内容审查。请先限定记录范围，再核对自由文本、接收位置和可见范围。后续入库沿用目标库的格式、权限与发布规则。不要传入其他插件的配置。
