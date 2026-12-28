---
name: datawork-upload-ingest
description: Discover or create DataWork knowledge bases, upload single or batch documents, trigger external data-source syncs, poll ingestion jobs, handle failures, and explicitly publish ready versions so files become searchable. Use whenever the user asks to upload files, create a knowledge base, check ingestion status, retry/cancel jobs, or publish/reprocess/rollback document versions.
---

# DataWork Knowledge Base Provisioning, Upload & Publication Workflow

For a local field check or projection, use [local selection](#optional-local-selection-before-staging) and stop before authentication or upload. For an authorized upload, follow the ordered checks below.

Before setup, switching servers or starting OAuth (including a 401 retry), follow [datawork-auth-setup](../datawork-auth-setup/SKILL.md). Show the exact server origin and wait for the user's explicit selection before connecting. Resume here only after authentication succeeds. Reuse a valid session for ordinary requests on the same server.

## Step 1 — Preflight Server Write Capabilities

Before calling any write tool, call `health_check` on the target `datawork-system` MCP server and inspect `mode` and `capabilities`:
- Creating a knowledge base requires `capabilities.provision === true`.
- Single-file upload, retry, cancel, reprocess, publish, and rollback require `capabilities.ingestion === true`.
- Multi-file batch upload (`upload_documents_batch`) requires `capabilities.batch_ingest === true`.
- External data-source sync (`trigger_data_source_sync`) requires `capabilities.data_source_sync === true`.

Check the requested action independently. Stop before staging bytes or invoking a disabled operation. Do not attempt writes to test permissions.

- `write_diagnostics.disabled_flags` lists deployment flags that are off or unset. Creation needs `RAG_PROVISION_ENABLED`. Staging a local file needs both `RAG_TRUSTED_API_ENABLED` and `RAG_INGESTION_ENABLED`. Ingestion and publication need `RAG_INGESTION_ENABLED`. Batch and even single XLSX, HTML, HTM, JSON and JSONL files also require `RAG_FILE_INGEST_EXPANSION_ENABLED` and `RAG_PUBLIC_MCP_FILE_INGEST_ENABLED` (check `batch_ingest`).
- If `scope.write_permissions` is present, require the corresponding grant before proceeding (`knowledge_base.create`, `document.write`, or `document.publish`). Check target organization and library scope separately. Older servers may omit both diagnostic fields. Use capability booleans and library metadata, never infer grants from `permissions_count` or `mode=full`.
- Report disabled deployment flags to the operator and missing grants to the account administrator. For stalled jobs check the `rag-api` profile and provision/ingestion workers. Do not change deployment settings or reauthorize to resolve a disabled flag.

## Step 2 — Discover & Select Target Knowledge Base (Demand-Driven)

1. Call `list_knowledge_bases(status="active")` (follow `next_cursor` if paginated).
2. Choose the target library type according to the user's or collector administrator's stated business need, department scope, and read/write permissions — never hardcode a single library type:
   - **Document libraries (`type` = `default` or `custom`)**: for narrative documents, intelligence cards, PDFs/Office files, full-text RAG (`retrieve`), and structured file listings (`retrieve_files`).
   - **Data-table libraries (`type` = `data`)**: for flattened CSV/XLSX/JSON table snapshots intended for privacy-preserving aggregation and multi-table SQL JOINs (`list_data_tables` / `query_data_table`). Never upload unstructured PDFs into `data` libraries or attempt `retrieve` on them; verify published table snapshots with `list_data_tables`.
   - Exclude `faq` libraries for general document or table uploads.
3. Match the user's requested library by `name`, `description`, `type`, and `organization_id`:
   - If one unambiguous matching KB exists, use its `knowledge_base_id`.
   - If multiple plausible KBs exist, list their names, types, descriptions, and `organization_id`s and confirm with the user before uploading.
   - If the list has **no suitable KB** (empty or user asks for a new library), proceed to Step 3 and decide `type="custom"` vs `type="data"` from the user's requirements, department ownership, and access policy.

## Step 3 — Create a Knowledge Base When Empty or Requested

1. Verify `health_check.capabilities.provision === true`.
2. Determine `organization_id` and `type` (`"custom"` for document/RAG libraries, `"data"` for structured table libraries):
   - Reuse the user's authorized `organization_id` seen in `list_knowledge_bases`, or ask the user which organization/department should own the new library (never guess an arbitrary organization ID).
3. Call `create_knowledge_base`:
   - Arguments: `{ organization_id, name, type?: "custom" | "data", description?, storage_policy? }`
   - Same `(organization_id, trimmed name, description)` replays the original job; mismatched description returns a conflict.
4. Poll `get_job(job_id)` until `status === "succeeded"` (or terminal failure).
5. Re-call `list_knowledge_bases` to confirm the newly provisioned `knowledge_base_id` is visible in live scope before uploading.

## Step 4 — Stage & Upload Files (Strict Zero-Inline-Bytes Boundary)

MCP write tools **never** accept file paths, remote URLs, or inline file bytes. Choose the matching path:

For paths A and B, first confirm the client can securely stage multipart files for the same user, enterprise and library. WorkBuddy connector OAuth alone does not supply a shell token. Never extract client credentials or ask the user to paste them into chat. If staging is unavailable, explain the limitation and offer the web upload flow or a client with secure multipart support.

Use `list_knowledge_bases(include_document_fields=true)` to discover `organization_vocabularies`. For each file, supply a factual `description` (up to 300 characters) as the L0 summary when supported by the file or user. Use a virtual directory such as `/采购/华东` for `hierarchy_path`, excluding the file name. Pass controlled `tags` such as `["area:上海"]`. Omit uncertain values. Choose `rule_only` for zero model cost or defer to library policy with `auto`. Use `force_llm` only when requested. Metadata never replaces the server-issued `upload_ref`.

### Path A: Single File Upload (1 file)
1. Stage the local file via `dw file stage` (recommended when terminal is available) or REST `multipart/form-data` using the user's Bearer token (`dw_sys_...` or OAuth `dw_oat_...`):
   ```sh
   node dw.mjs file stage /path/to/file.pdf --kb "$KB_ID" --json
   # Or complete stage + MCP upload + wait + explicit publish in one audited command:
   node dw.mjs file upload /path/to/file.pdf --kb "$KB_ID" --path /采购 --wait --publish --confirm --reason "Approved"
   ```
   Or via `curl`:
   ```sh
   curl -sS -X POST "<DATAWORK_ORIGIN>/v1/knowledge-bases/<KB_ID>/uploads" \
     -H "Authorization: Bearer $TOKEN" \
     -F "file=@/path/to/file.pdf"
   ```
   - Capture the returned `upload_ref` (`ur_...`, valid for **15 minutes**).
   - Optional: call `GET <DATAWORK_ORIGIN>/v1/knowledge-bases/<KB_ID>/pipelines` only if the user needs a specific `pipeline_id` or `document_type`.
2. Call MCP `upload_document`:
   - Arguments: `{ knowledge_base_id, upload_ref, idempotency_key, pipeline_id?, document_type?, hierarchy_path?, tags?, description?, l0_mode? }`
   - Generate a deterministic `idempotency_key` per logical upload and reuse the exact same key on retries before `upload_ref` expires.
   - Save returned `job_id`, `document_id`, and `version_id`.

### Path B: Multi-File Batch Upload (2–10 files, total <= 500 MB)
1. Verify `capabilities.batch_ingest === true`.
2. Stage each file via `POST /v1/knowledge-bases/<KB_ID>/uploads` to obtain distinct `upload_ref` values.
3. Call MCP `upload_documents_batch`:
   - Arguments: `{ knowledge_base_id, items: [{ upload_ref, idempotency_key, pipeline_id?, document_type?, hierarchy_path?, tags?, description?, l0_mode? }, ...] }` (1–10 items; never repeat an `upload_ref`).
   - Save returned `batch_id` and per-item `job_id`s.

### Path C: Large Corpus / Connected External Drive (100+ files or DingTalk / Feishu / S3)
1. Call `list_data_source_connections(knowledge_base_id?)` to discover active authorized connections (never ask for raw S3/wiki secrets in chat).
2. Call `trigger_data_source_sync(connection_id, knowledge_base_id, mode="incremental"|"full"|"reconcile", idempotency_key)`.
3. Track progress via `get_data_source_sync_job(job_id)` (`discovered`, `synced`, `failed`).

For a local directory, use `dw ingest --mode sync`. The directory keeps a versioned `.dw-ingest-state/index.json` with a stable sync-root identity and remote document/version bindings. Run a dry-run first when a directory was moved, copied, renamed, or contains duplicate content. If the CLI reports `needs_confirmation`, pass an explicit `--confirm-rename "old/path=>new/path"` only after verifying the source file. Use `--adopt-root` when intentionally attaching a moved directory to its existing root identity. The command uses a local lock, rechecks the file SHA-256 before upload, and leaves removed remote files for explicit review.

## Step 5 — Monitor Processing Status & Recover from Failures

Inspect `pipeline_stages`, `profile_conflicts` and `recoverable_actions` via `get_document` or `get_ingestion_batch`. After publication, verify `l0_source`, tags and path with `retrieve_files`. Use `update_document_metadata` only for a user-authorized correction with management rights.


- Single file: poll `get_job(job_id)` periodically (avoid tight spin loops; report `status`, `stage`, `progress`, `retryable`).
- Batch: poll `get_ingestion_batch(knowledge_base_id, batch_id)` to track every file item's admission and job status.
- Failure & control handling:
  - If a job fails with `retryable === true`, call `retry_job(job_id)` (retries in place without creating a new version).
  - If a queued job must be aborted while still at `received` stage, call `cancel_job(job_id)` (later stages return `job_state_conflict`).
  - If a file was rejected before ingestion (e.g., corrupted file header / unsupported format / 413), explain the exact error code and message to the user.

## Step 6 — Explicitly Publish (`ready` -> `published`)

**Critical invariant**: When `get_job` succeeds, the document version stops at `version_status = "ready"` and is **NOT searchable** until explicitly published.

1. Inspect `get_document(knowledge_base_id, document_id)` or `get_document_versions(knowledge_base_id, document_id)` to confirm the version is `ready` and check whether a `current_version_id` is already published.
2. If replacing an existing published version, confirm with the user first (unless they explicitly asked to upload and publish directly).
3. Call `publish_document_version`:
   - Arguments: `{ knowledge_base_id, document_id, version_id, confirm: true, reason: "<concise audit reason>", expected_current_version_id? }`
   - Pass `expected_current_version_id` (or `null` for first publish) to guard against concurrent publication conflicts (`409 publication_conflict`).
4. Report the published `document_id`, `version_id`, and knowledge base name so the user can immediately query it.

## Lifecycle Operations (Reprocess, Rollback, Archive & Controlled Deletion)

- **Reprocess existing source bytes** without overwriting history or current published version: call `reprocess_document(knowledge_base_id, document_id, version_id, confirm: true, reason, idempotency_key)` (or `dw doc reprocess`), poll `get_job`, then explicitly publish when `ready`.
- **Restore a previously published archived version**: inspect `get_document_versions`, confirm target archived `version_id`, then call `rollback_document_version(knowledge_base_id, document_id, version_id, confirm: true, reason, expected_current_version_id?)` (or `dw doc rollback`).
- **Archive (unpublish) or queue durable deletion**: call `delete_document(knowledge_base_id, document_id, version_id?, mode="archive"|"delete", confirm: true, reason, expected_current_version_id?)` (or `dw doc archive` / `dw doc delete`). Default `mode="archive"` retires versions from retrieval while preserving immutable history and audit logs. `mode="delete"` requires enterprise/platform admin role and applies only to unpublished, unarchived versions that pass deletion-plan reference checks.

## Optional local selection before staging

Start from an explicit storage request or an already agreed selection.
Reuse the agreed scope. Ask only about missing storage decisions such as
library, path, access, overwrite or publication. Do not repeat upstream
questions about business goals, collection rules or presentation. An input
file alone does not authorize upload. If only local checks were requested,
stop after validation without connecting or initiating authentication.
Start with a file containing only approved rows. Inspect it locally, then use
`node dw.mjs records select input.json --include-field code --include-field name --key code --confirm -o selected.json`
only for fields the user has authorized. This creates a new local file and never
uploads it. Inspect free text for sensitive values. Use the existing capability,
permission, format and publication checks before any upload. Read back the
published version and confirm a representative search result before reporting
success. Keep operation IDs and credentials inside their originating service.

### Reviewed record batches

Work in one trusted private directory per review workflow. Use a JSON spec with origin (exact server origin), kb (document library UUID), visibility ("kb-members", inheriting that library's access), operation ("upload" or "publish"), expires (ISO timestamp with offset), fields (selected column names), key (unique included column) and records (1–100 flat rows). Inspect selected values with the reviewer before any approval. Only metadata is printed by the plan. Changes to selected content, field order, operation, expiry or destination require a new review. For a correction include revisions keyed by 1-based row number with the explicitly reviewed document_id and version_id. Never infer replacement from a filename.

1. Run `node dw.mjs receipts plan spec.json --dir PRIVATE_DIR` locally. Verify the actual target, visibility, operation, row numbers and digests with the user.
2. Record explicit decisions with `node dw.mjs receipts approve spec.json --dir PRIVATE_DIR --key REVIEW --field 1 --field 3 --confirm`. Substitute reject or revoke for those decisions. Revocation stops future attempts. It does not undo a completed write. Keep the original spec for revoking a superseded plan. Decisions are local and assume a trusted operator.
3. Only for an authorized batch, run `node dw.mjs receipts run spec.json --dir PRIVATE_DIR --key REVIEW --confirm` using the already authorized profile. No interactive login. Missing grants, unconfirmed targets and expired plans require review. Every retry must use this same private directory. Protect it like session state because it can temporarily contain a staging reference.
4. Use `receipts status spec.json --dir PRIVATE_DIR` and inspect each phase and issue. Repeat run for processing or uncertain outcomes. Reconcile a stale staging reference manually before any replacement. An upload can stop at ready. Publication needs separate publication scope, current-version checks and a matching citation with a source hash. Report published_unverified separately. A failed readback never triggers another upload. Do not share local journals, source specs or staging references.
