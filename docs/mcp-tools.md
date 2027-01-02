# DataWork MCP Tools Reference

DataWork exposes two independent stateless **Streamable HTTP** MCP endpoints (`POST` only; `GET` / `DELETE` return `405 Method Not Allowed`). Every request must include:

- `Content-Type: application/json`
- `Accept: application/json, text/event-stream`
- `Authorization: Bearer <token>` matching the target endpoint

JSON-RPC batches are not supported, and request bodies are capped at 64 KiB. Business failures are returned as MCP tool results with `result.isError = true` and a `{ code, message, request_id }` payload matching the REST API contract.

---

## 1. System MCP (`POST /v1/mcp` — 43 Tools)

Authenticate using MCP OAuth 2.1 or a user-scoped system token issued by the user or an administrator. DataWork re-evaluates user status, enterprise membership, organization role, knowledge-base scope, and `download_policy` on every call.

### 1.1 Health & Discovery (2 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `health_check` | Read-only | OAuth or system token | `{}` | Verify service health (`ok` / `degraded` / `unavailable`), deployment `mode` (`full` / `readonly`), structured server `capabilities` (`read`, `provision`, `ingestion`, `batch_ingest`, `data_source_sync`), `instance_version`, instance info, authorized scope summary, and core dependency readiness. Call immediately after client setup to discover whether write tools are enabled before invoking mutations. |
| `list_knowledge_bases` | Read-only | `knowledge_base.read` (`document.read` if `include_document_fields=true`) | `organization_id?`, `type?` (`default`\|`faq`\|`custom`\|`data`), `status?` (`active`), `limit?` (1–100), `cursor?`, `include_document_fields?` | List authorized active knowledge bases with pagination (`next_cursor`), KB-level `storage_policy` (`managed`\|`external_synced`\|`external_reference`), accurate `capabilities`, and optional filterable document profile fields. |

`health_check` capability matrix fields (returned on authenticated `/v1/mcp` calls):
- `mode`: `'full'` when server provisioning or ingestion write flags are enabled; `'readonly'` otherwise.
- `capabilities`: `{ read: true, provision, ingestion, batch_ingest, data_source_sync }` — inspect these booleans before attempting write tools so read-only deployments do not needlessly hit `503 service_unavailable`.
- `instance_version`: running DataWork application version string.
- `write_diagnostics.disabled_flags` (optional) lists switch names whose effective value is not `true` for creation, staging, basic ingestion or structured/batch MCP ingestion. Only consider switches required by the requested operation.
- `scope.write_permissions` (optional) lists current grants among `knowledge_base.create`, `document.write` and `document.publish`. An empty array means no such grant. Absence on older servers leaves grants unknown. Organization and library checks still apply.
- Check `RAG_TRUSTED_API_ENABLED` and `RAG_INGESTION_ENABLED` for REST upload staging. Structured/batch ingestion switches (`RAG_FILE_INGEST_EXPANSION_ENABLED`, `RAG_PUBLIC_MCP_FILE_INGEST_ENABLED`, `RAG_PUBLIC_REST_FILE_INGEST_ENABLED`) are **enabled by default** (only explicit `=false` disables them as an operational circuit breaker). `write_diagnostics.extraction_model_configured` indicates whether the default `extraction` model is configured for Document Profile backfill. A client needs a secure authorized multipart uploader to obtain an `upload_ref`. See [upload steps](./public-api.md).

For L0 discovery, inspect `organization_vocabularies`, `root_paths` and `filter_operators` with `include_document_fields=true`. Use the same flat filters in `browse_knowledge_tree`, `retrieve_files` and `retrieve` with `document.read` and `rag.retrieve`. Direct metadata filtering searches the whole matching scope. Explicit `version_ids` remain limited to 20.

```json
{
  "path_prefix": "/采购",
  "tags": {"all":["area:上海"],"none":["type:草稿"]},
  "filters":[{"field":"amount","operator":"between","value":[100,200]}]
}
```

Use `tags.any`, `tags.all` and `tags.none` with canonical terms or aliases. Optional `source_systems`, `published_range` and `source_modified_range` accept a source array and ISO ranges with inclusive `gte` and exclusive `lt`. Each filter has an optional `knowledge_base_id`, a `namespace` (default `profile`, also `source`, `system`, `tag`), `field`, `operator` and optional `value`. Use scalar values for `eq`, `neq`, `contains`, `prefix`, `gt`, `gte`, `lt`, `lte`, arrays for `contains_any`, `contains_all`, `not_in`, a pair for inclusive `between`, and omit the value for `is_empty` and `is_not_empty`. The legacy UUID-keyed `field_filters` remain available for file discovery. Correct a rejected filter using `recovery_hint`.

`retrieve_files` returns `matched_total`, `normalized_filters`, optional `facets`, and per-version `display_title`, `original_file_name`, `original_path`, `hierarchy_path`, `virtual_path_source`, `catalog_status`, virtual URIs, tags, and summaries. Check `scope_summary` and `zero_hit_diagnostics` in `retrieve`. Administrators can request `include_diagnostics: true` and up to 50 `explain_document_ids` to inspect document-level exclusions and candidate scores.

### 1.2 Retrieval, Relations & Original Source (8 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `retrieve` | Read-only | `rag.retrieve` (+ `document.read` if `version_ids` set) | `query` (1–8000 chars), `knowledge_base_ids?` (max 100 **document** KB UUIDs; exclude `faq`/`data` libraries), `retrieval_profile_id?` (`baseline-v1`), `version_ids?` (1–20 UUIDs) | Hybrid vector + BM25 + rerank document retrieval with exact-version citations and source metadata (supports explicit page/slide targeting such as `第23页`). |
| `retrieve_files` | Read-only | `rag.retrieve` + `document.read` | Optional `query`, `field_filters`, `document_ids`, `knowledge_base_ids` (**document** KBs only; exclude `faq`/`data`), `include_fields` (**custom `document_fields` keys only** — built-in metadata like `file_name`/`source_hash`/`version_id` is always returned and must not be passed here), `sort`, `limit`, `cursor` | Find or paginate authorized published files by file name, title, or typed custom profile field filters grouped by knowledge base. |
| `retrieve_files_evidence` | Read-only | `rag.retrieve` + `document.read` | `query`, `version_ids` (up to 20 authorized version UUIDs), optional `max_chunks_per_file` | Retrieve structured evidence and exact citations with an independent per-version recall budget across up to 20 versions. Distinguishes `evidenced`, `no_evidence`, `not_processed`, `timeout`, `permission_denied`, and `failed` (`no_evidence` means un-recalled, not absent from source; retry `retryable_version_ids` on `partial`). |
| `get_file_relations` | Read-only | `document.read` | Target `knowledge_base_id`, `document_id`, `version_id` (plus optional relation filters) | Query parent documents, child attachments, same-group files, and manual relations within authorized scope. |
| `browse_knowledge_tree` | Read-only | `document.read` + `rag.retrieve` | Optional `knowledge_base_ids`, flat filters, `depth` (1–3), `include_facets`, `facet_limit` | L0 dynamic counts within published scope. |
| `get_document_outline` | Read-only | `document.read` | `knowledge_base_id`, `document_id`, `version_id?` | L1 published sections, summary, tags, profile and stage status. |
| `read_document_chunks` | Read-only | `document.read` | `knowledge_base_id`, `document_id`, `version_id`, `selector`, `max_chars?` (default 12000) | L2 use one of `section_id`, `page_range`, `slide_range`, `sheet_name`, `chunk_range`, or `timecode_range` (`[start_ms, end_ms]`). Inclusive pairs start at 1 for pages and slides, 0 for chunks and timecodes. Resume with `next_selector`. |
| `get_document_source` | Read-only | `document.read` + KB `download_policy` | `knowledge_base_id`, `document_id`, `version_id` | Return an exact authorized document version binary as an MCP `resource` (`base64` blob + SHA-256 metadata). Enforces live scope and knowledge-base `download_policy`; inline cap is **10 MiB** (larger files return `413 file_too_large` and should use the REST source endpoint). |

### 1.3 Document, Version & Job Management (16 Tools)

Write tools require the server-side feature flags (`RAG_PROVISION_ENABLED=true` for knowledge-base creation; `RAG_INGESTION_ENABLED=true` for document ingestion and lifecycle mutations; structured/batch circuit-breaker flags `RAG_FILE_INGEST_EXPANSION_ENABLED` & `RAG_PUBLIC_MCP_FILE_INGEST_ENABLED` default to `true` unless explicitly set to `false`). On read-only deployments (such as the default Demo), write tools return `503 service_unavailable`.

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `create_knowledge_base` | Write | `knowledge_base.create` | `organization_id`, `name`, `description?` | Create a custom knowledge base asynchronously. Replays original job on identical fields; conflicts on mismatched description. |
| `upload_document` | Write | `document.write` | `knowledge_base_id`, `upload_ref` (`ur_...`), `idempotency_key`, `target_document_id?`, `confirm_new_version?`, `pipeline_id?`, `document_type?` | Consume a Server-issued 15-minute `upload_ref` from `POST /v1/knowledge-bases/{id}/uploads`. Supports explicit new-version upload via `target_document_id` + `confirm_new_version` and reports advisory `duplicate_matches` when another active document shares the same `source_hash`. Produces a `ready` version requiring explicit publication. Never accepts URLs, paths, or inline file bytes. |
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
| `update_document_metadata` | Write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id`, optional `version_id`, one or more of `description`, `hierarchy_path`, `tags`, `profile_overrides`, `trigger_llm_l0` | Audited metadata edit without parsing or embedding. |
| `delete_document` | Destructive write | `knowledge.manage` + `document.write` + `document.publish` (enterprise/platform admin for `mode="delete"`) | `knowledge_base_id`, `document_id`, optional `version_id`, `mode?` (`archive`\|`delete`, default `archive`), `confirm: true`, `reason`, `expected_current_version_id?`, `confirm_historical_impact?`, `operation_id?` | Archive (unpublish while preserving immutable version history) or queue durable deletion for unpublished, unarchived versions passing deletion plan guards. |
| `link_file_relation` | Write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id`, `target_document_id`, `kind?` (`related`\|`reference`\|`supersedes`\|`revision`\|`supplement`\|`renewal`\|`derived_from`\|`approved_by`), `version_id?`, `target_version_id?`, `note?` | Create or confirm an audited relation between two active documents in the same knowledge base (including multimodal `derived_from` and compliance `approved_by` lineage). |
| `unlink_file_relation` | Destructive write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id`, `relation_id`, `version_id?` | Revoke an active manual file relation by `relation_id` with audit trail. |

Upload metadata applies per item on both upload tools. Pass a factual `description` up to 300 characters, virtual directory `hierarchy_path`, controlled `tags`, optional `profile_overrides` and `l0_mode` (`auto`, `rule_only`, `force_llm`). Inspect `pipeline_stages`, `recoverable_actions` and `profile_conflicts` on the returned document version or batch item.

### 1.4 External Data Source Sync (3 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `list_data_source_connections` | Read-only | `document.read` | `connector_type?` (`dingtalk_wiki`\|`feishu_wiki`\|`s3_compatible`), `knowledge_base_id?`, `limit?` (1–100, default 50) | List authorized external data-source connections in scope. Never returns credentials or secrets. |
| `trigger_data_source_sync` | Write | `document.write` | `connection_id`, `knowledge_base_id`, `mode?` (`incremental`\|`full`\|`reconcile`, default `incremental`), `idempotency_key` | Queue an asynchronous sync job for an active authorized connection. Replays existing job for identical `idempotency_key`. |
| `get_data_source_sync_job` | Read-only | `document.read` | `job_id` | Inspect sync job status, counts (`discovered`, `synced`, `failed`), error message, and timestamps. |

### 1.5 Data Knowledge Base Analytics (2 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `list_data_tables` | Read-only | `knowledge_base.read` + `document.read` | `knowledge_base_ids?` (`kind="data"` KBs only), `limit?` (1–100) | List published structured data tables (CSV/XLSX/JSON) with sanitized `safeTableProfile` column schemas, sheets, and row counts. Never returns raw rows. |
| `query_data_table` | Read-only | `rag.retrieve` + `document.read` | `knowledge_base_id`, `version_id?` or `tables[]` (1–8 aliases), `mode?` (`aggregate`\|`sql`), structured multi-condition `filter` (`AND`/`OR`/`IN`/`between`) or read-only aggregated `sql` (`SELECT`/`WITH`), `minimum_group_size?`, `max_rows?` | Run deterministic privacy-preserving analytics (multi-condition aggregation, multi-table `JOIN`, YoY/MoM window calculations, percentiles) with mandatory K-anonymity group suppression and physical omission of sensitive columns. |

### 1.6 Multimodal Asset Preview, Access & Timecode Search (3 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `get_asset_preview` | Read-only | `document.read` | `knowledge_base_id`, `document_id`, `version_id?`, `artifact?` (`manifest`\|`cover`\|`preview`\|`sprite_sheet`\|`table_preview`\|`waveform`), `inline_bytes?` | Retrieve live-ACL-protected Layer 2A static asset snapshots and optional Layer 2B proxy metadata for published files (including `external_reference` zero-copy assets) without fetching external Master files. |
| `search_media_segments` | Read-only | `document.read` | `query`, `knowledge_base_ids?`, `document_id?`, `media_kind?` (`video`\|`audio`), `speaker?`, `start_ms_min?`, `end_ms_max?`, `limit?` (1–50) | Search indexed video/audio transcripts and scene captions within live authorized scope and return exact timecode locators (`start_ms`, `end_ms`, `speaker`, `keyframe_key`) plus ACL-protected preview URLs. |
| `resolve_asset_access` | Read-only | `document.read` + KB `download_policy` | `knowledge_base_id`, `document_id`, `version_id?`, `ttl_seconds?` (60–900) | Step 2 of atomic two-step retrieval: enforce live ACL and KB `download_policy` and return zero-proxy original access descriptor (`proxy_download` for `managed_blob`, short-lived S3/OSS SigV4 `presigned_url` with HTTP 206 Byte-Range, or `local_mount_uri` for NAS/`dw-edge` assets). |

### 1.7 Async Cataloging, Exemplar Retrieval, External QC & HITL Governance (9 Tools)

| Tool | Mode | Required Permission | Arguments | Purpose |
| --- | --- | --- | --- | --- |
| `list_pending_catalog_files` | Read-only | `knowledge.manage` + `document.write` | `knowledge_base_id`, `source_system?`, `limit?` (1–100) | List parsed files awaiting external Agent cataloging (`catalog_status="pending"`), including Tier 0 envelope clues and `is_opaque_filename` signals. |
| `find_catalog_exemplars` | Read-only | `knowledge.manage` + `document.write` | `knowledge_base_id`, `query?`, `file_name?`, `original_path?`, `exclude_document_id?`, `limit?` (1–20) | Retrieve Top-K confirmed in-library catalog exemplars (`manual_locked` prioritized over `auto_applied`) via `pg_trgm` similarity so Agents align L1 virtual paths, logical titles, and SKOS tags with existing library conventions. |
| `apply_catalog_suggestion` | Write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id`, `version_id?`, `suggested_virtual_path?`, `suggested_title?`, `tags?`, `profile_fields?`, `confidence`, `reasoning_tier`, `reasoning_summary?`, `evidence?` | Apply a progressive cataloging suggestion under KB `virtual_path_policy`, `title_policy`, and soft-gate invariants; never overwrites `original_path`, `original_file_name`, or `manual` locks; stages low-confidence or OOV items and stores a rollback snapshot. |
| `rollback_catalog_suggestion` | Destructive write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id`, `version_id?`, `expected_catalog_revision?` | Roll back the latest automated cataloging suggestion using its persisted rollback snapshot, restoring prior virtual path, logical title, and tags cleanly. |
| `list_catalog_review_queue` | Read-only | `knowledge.manage` + `document.write` | `knowledge_base_id`, `limit?` (1–200) | List pending catalog review items (low-confidence virtual paths/titles/fields, candidate tags, and OOV terms) awaiting human or agent HITL review. |
| `resolve_catalog_review` | Write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id`, `version_id?`, `action` (`approve`\|`reject`), `approved_virtual_path?`, `approved_title?`, `learn_aliases?` | Approve (locking virtual path, logical title, and fields as `manual_locked`) or reject a pending catalog review item, optionally learning corrected raw terms as SKOS aliases. |
| `list_duplicate_candidates` | Read / optional scan | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id?`, `status?`, `scan?` (`true`\|`false`), `threshold?` (`0.3..1.0`), `limit?` (1–100) | List cross-document exact/near-duplicate and incremental revision (`revision_containment`) candidates for HITL review; pass `scan=true` to trigger an on-demand KB scan before listing. |
| `resolve_duplicate_candidate` | Write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `candidate_id`, `decision` (`confirmed_duplicate`\|`dismissed`), `link_relation_kind?`, `note?` | Confirm or dismiss a duplicate/revision candidate, optionally linking a formal file relation (`supersedes`, `revision`, `supplement`, `related`) atomically. |
| `submit_external_qc_writeback` | Write | `knowledge.manage` + `document.write` | `knowledge_base_id`, `document_id`, `version_id?`, `checker_id`, `status`, `score?`, `note?`, `extra_tags?` | Record an external domain quality-check verdict as standardized `qc:*` tags and observation metadata on a document version without introducing blocking gates into DataWork core. |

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
