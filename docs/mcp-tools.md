# DataWork MCP Tools Reference

DataWork exposes two independent stateless **Streamable HTTP** MCP endpoints (`POST` only; `GET` / `DELETE` return `405 Method Not Allowed`). Every request must include:

- `Content-Type: application/json`
- `Accept: application/json, text/event-stream`
- `Authorization: Bearer <token>` matching the target endpoint

JSON-RPC batches are not supported, and request bodies are capped at 64 KiB. Business failures are returned as MCP tool results with `result.isError = true` and a `{ code, message, request_id }` payload matching the REST API contract.

---

## 1. System MCP (`POST /v1/mcp` — 22 Tools)

Authenticate using MCP OAuth 2.1 or a user-scoped system token issued by the user or an administrator. DataWork re-evaluates user status, enterprise membership, organization role, knowledge-base scope, and `download_policy` on every call.

### 1.1 Health & Discovery (2 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `health_check` | Read-only | OAuth or system token | `{}` | Verify service health (`ok` / `degraded` / `unavailable`), deployment `mode` (`full` / `readonly`), structured server `capabilities` (`read`, `provision`, `ingestion`, `batch_ingest`, `data_source_sync`), `instance_version`, instance info, authorized scope summary, and core dependency readiness. Call immediately after client setup to discover whether write tools are enabled before invoking mutations. |
| `list_knowledge_bases` | Read-only | `knowledge_base.read` (`document.read` if `include_document_fields=true`) | `organization_id?`, `type?` (`default`\|`faq`\|`custom`\|`data`), `status?` (`active`), `limit?` (1–100), `cursor?`, `include_document_fields?` | List authorized active knowledge bases with pagination (`next_cursor`) and optional filterable document profile fields. |

`health_check` capability matrix fields (returned on authenticated `/v1/mcp` calls):
- `mode`: `'full'` when server provisioning or ingestion write flags are enabled; `'readonly'` otherwise.
- `capabilities`: `{ read: true, provision, ingestion, batch_ingest, data_source_sync }` — inspect these booleans before attempting write tools so read-only deployments do not needlessly hit `503 service_unavailable`.
- `instance_version`: running DataWork application version string.
- `write_diagnostics.disabled_flags` (optional) lists switch names whose effective value is not `true` for creation, staging, basic ingestion or structured/batch MCP ingestion. Only consider switches required by the requested operation.
- `scope.write_permissions` (optional) lists current grants among `knowledge_base.create`, `document.write` and `document.publish`. An empty array means no such grant. Absence on older servers leaves grants unknown. Organization and library checks still apply.
- Check `RAG_TRUSTED_API_ENABLED` and `RAG_INGESTION_ENABLED` for REST upload staging. MCP batch uploads and individual XLSX, HTML, HTM, JSON and JSONL files also need `RAG_FILE_INGEST_EXPANSION_ENABLED` and `RAG_PUBLIC_MCP_FILE_INGEST_ENABLED`. A client needs a secure authorized multipart uploader to obtain an `upload_ref`. See [upload steps](./public-api.md).

### 1.2 Retrieval, Relations & Original Source (5 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `retrieve` | Read-only | `rag.retrieve` (+ `document.read` if `version_ids` set) | `query` (1–8000 chars), `knowledge_base_ids?` (max 100 **document** KB UUIDs; exclude `faq`/`data` libraries), `retrieval_profile_id?` (`baseline-v1`), `version_ids?` (1–20 UUIDs) | Hybrid vector + BM25 + rerank document retrieval with exact-version citations and source metadata (supports explicit page/slide targeting such as `第23页`). |
| `retrieve_files` | Read-only | `rag.retrieve` + `document.read` | Optional `query`, `field_filters`, `document_ids`, `knowledge_base_ids` (**document** KBs only; exclude `faq`/`data`), `include_fields` (**custom `document_fields` keys only** — built-in metadata like `file_name`/`source_hash`/`version_id` is always returned and must not be passed here), `sort`, `limit`, `cursor` | Find or paginate authorized published files by file name, title, or typed custom profile field filters grouped by knowledge base. |
| `retrieve_files_evidence` | Read-only | `rag.retrieve` + `document.read` | `query`, `version_ids` (up to 20 authorized version UUIDs), optional retrieval controls | Retrieve structured evidence and exact citations grouped per `version_id` for cross-file comparison. |
| `get_file_relations` | Read-only | `document.read` | Target `knowledge_base_id`, `document_id`, `version_id` (plus optional relation filters) | Query parent documents, child attachments, same-group files, and manual relations within authorized scope. |
| `get_document_source` | Read-only | `document.read` + KB `download_policy` | `knowledge_base_id`, `document_id`, `version_id` | Return an exact authorized document version binary as an MCP `resource` (`base64` blob + SHA-256 metadata). Enforces live scope and knowledge-base `download_policy`; inline cap is **10 MiB** (larger files return `413 file_too_large` and should use the REST source endpoint). |

### 1.3 Document, Version & Job Management (12 Tools)

Write tools require the server-side feature flags (`RAG_PROVISION_ENABLED=true` for knowledge-base creation; `RAG_INGESTION_ENABLED=true` for document ingestion and lifecycle mutations; plus `RAG_FILE_INGEST_EXPANSION_ENABLED=true` & `RAG_PUBLIC_MCP_FILE_INGEST_ENABLED=true` for `upload_documents_batch`). On read-only deployments (such as the default Demo), write tools return `503 service_unavailable`.

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `create_knowledge_base` | Write | `knowledge_base.create` | `organization_id`, `name`, `description?` | Create a custom knowledge base asynchronously. Replays original job on identical fields; conflicts on mismatched description. |
| `upload_document` | Write | `document.write` | `knowledge_base_id`, `upload_ref` (`ur_...`), `idempotency_key`, `pipeline_id?`, `document_type?` | Consume a Server-issued 15-minute `upload_ref` from `POST /v1/knowledge-bases/{id}/uploads`. Produces a `ready` version requiring explicit publication. Never accepts URLs, paths, or inline file bytes. |
| `upload_documents_batch` | Write | `document.write` | `knowledge_base_id`, `items` (1–10 items of `{ upload_ref, idempotency_key, pipeline_id?, document_type? }`) | Consume up to 10 `upload_ref` entries (total ≤ 500 MB) into a durable ingestion batch. |
| `get_ingestion_batch` | Read-only | `document.read` | `knowledge_base_id`, `batch_id` | Inspect a durable public ingestion batch and each file item's job status. |
| `get_document` | Read-only | `document.read` | `knowledge_base_id`, `document_id` | Read latest and currently published version metadata. |
| `get_document_versions` | Read-only | `document.read` | `knowledge_base_id`, `document_id` | List all immutable versions of a document, newest first. |
| `reprocess_document` | Write | `document.write` | `knowledge_base_id`, `document_id`, `version_id`, `confirm: true`, `reason`, `idempotency_key` | Create a new minor processing version from fixed source bytes without mutating history or the published version. |
| `publish_document_version` | Destructive write | `document.publish` | `knowledge_base_id`, `document_id`, `version_id`, `confirm: true`, `reason`, `expected_current_version_id?` | Atomically validate and publish a `ready` version, archiving the previous published version. |
| `rollback_document_version` | Destructive write | `document.publish` | `knowledge_base_id`, `document_id`, `version_id`, `confirm: true`, `reason`, `expected_current_version_id?` | Restore a previously published `archived` version with audit trail. |
| `get_job` | Read-only | `document.read` or `knowledge_base.create` | `job_id` | Query a provisioning or document ingestion job's status, stage, progress, and retryability. |
| `retry_job` | Write | `document.write` | `job_id` | Retry a failed retryable document ingestion job without creating a new version. |
| `cancel_job` | Destructive write | `document.write` | `job_id` | Cancel a queued ingestion job still at `received` stage; later stages return `job_state_conflict`. |

### 1.4 External Data Source Sync (3 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `list_data_source_connections` | Read-only | `document.read` | `connector_type?` (`dingtalk_wiki`\|`feishu_wiki`\|`s3_compatible`), `knowledge_base_id?`, `limit?` (1–100, default 50) | List authorized external data-source connections in scope. Never returns credentials or secrets. |
| `trigger_data_source_sync` | Write | `document.write` | `connection_id`, `knowledge_base_id`, `mode?` (`incremental`\|`full`\|`reconcile`, default `incremental`), `idempotency_key` | Queue an asynchronous sync job for an active authorized connection. Replays existing job for identical `idempotency_key`. |
| `get_data_source_sync_job` | Read-only | `document.read` | `job_id` | Inspect sync job status, counts (`discovered`, `synced`, `failed`), error message, and timestamps. |

---

## 2. Agent Bot MCP (`POST /v1/mcp/agent` — 4 Tools)

Authenticate with a connector-scoped Bot credential (`Authorization: Bearer dw_mcp_...`). Every call enforces the intersection of: enabled `wecom_mcp_server` connector × published `qa_agent` scenario × credential-authorized knowledge bases.

| Tool | Mode | Arguments | Purpose |
| --- | --- | --- | --- |
| `health_check` | Read-only | `{}` | Verify Agent Bot MCP readiness, instance identity, and credential scope summary. |
| `get_agent_info` | Read-only | `{}` | Return published agent name, description, published version, and bound knowledge base overview. |
| `ask_agent` | Read-only | `question` (1–4000 chars) | Run grounded QA against the published `qa_agent` scenario prompt and bound knowledge bases, returning citations. |
| `get_agent_file` | Read-only | `knowledge_base_id`, `document_id`, `version_id` | Download an authorized original source file cited by the Bot (enforces scope and knowledge-base `download_policy`). |

---

## 3. Quick Smoke Test via `curl`

```sh
export DATAWORK_ORIGIN=https://datawork.example.com

# Verify System MCP connectivity and scope
curl -sS "$DATAWORK_ORIGIN/v1/mcp" \
  -H "Authorization: Bearer $DATAWORK_SYSTEM_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"health_check","arguments":{}}}'

# Verify Agent Bot MCP connectivity
curl -sS "$DATAWORK_ORIGIN/v1/mcp/agent" \
  -H "Authorization: Bearer $DATAWORK_AGENT_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_agent_info","arguments":{}}}'
```

---

## 4. Common Error Codes

| Code | HTTP / MCP Status | Meaning |
| --- | --- | --- |
| `invalid_context` | HTTP `400` | Missing or malformed `dw_sys_` Bearer token (or `dw_mcp_` sent to `/v1/mcp`). |
| `unauthorized` | HTTP `401` | Token expired, revoked, malformed, user deactivated, or `dw_sys_` sent to `/v1/mcp/agent`. |
| `forbidden` | HTTP `403` | Connector `mcp-enabled` toggle is off or bound `qa_agent` scenario is unpublished. |
| `scope_violation` / `permission_denied` | `isError: true` / `403` | Missing required permission or target knowledge base / organization is outside live user scope (or blocked by `download_policy`). |
| `not_found` | `isError: true` / `404` | Target document, version, job, or connection does not exist in authorized scope. |
| `conflict` / `job_state_conflict` / `publication_conflict` | `isError: true` / `409` | Connection unavailable/expired, job already past cancellable stage, or concurrent version publication detected. |
| `file_too_large` | `isError: true` / `413` | File exceeds 10 MiB inline MCP resource limit; fetch via REST `GET /v1/knowledge-bases/{id}/documents/{docId}/versions/{verId}/source`. |
| `service_unavailable` | `isError: true` / `503` | Server provisioning/ingestion flag is disabled or a required dependency is temporarily unavailable. |
