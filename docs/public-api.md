# DataWork Public REST API Quick Reference

For automated pipelines (scheduled ingestion, large file downloads > 10 MiB, or server-to-server integration), DataWork provides a `/v1` public REST API alongside the MCP endpoints.

## Authentication & Security Boundaries

- **User-scoped System Token (`dw_sys_...`)**: Supported directly on MCP (`POST /v1/mcp`) and authorized read/source/chunk routes (including `GET /v1/knowledge-bases/{id}/documents/{docId}/versions/{verId}/source` and `.../chunks/{chunkId}` with `Authorization: Bearer dw_sys_...`).
- **Trusted Server Context (`x-rag-trusted-context`)**: Full server-to-server `/v1` endpoints require `RAG_TRUSTED_API_ENABLED=true` on an internal trusted network where your gateway strips external `x-rag-trusted-context` headers and injects signed/verified authorization context JSON. Never expose trusted `/v1` routes directly to browsers without gateway enforcement.
- **Standard error envelope**: `{ "code": "...", "message": "...", "request_id": "..." }`.

---

## Core Endpoint Summary

### Health Probes

| Method & Path | Description |
| --- | --- |
| `GET /v1/health/live` | Process liveness probe (`200`). |
| `GET /v1/health/ready` | Readiness check (`200 ready` / `503 not_ready`) across DB, vector store, object storage, and model config. |
| `GET /v1/health/version` | Runtime application version, build tag, and git SHA metadata. |

### Knowledge Bases & Pipelines

| Method & Path | Required Permission | Description |
| --- | --- | --- |
| `GET /v1/knowledge-bases` | `knowledge_base.read` | List authorized active knowledge bases (`organization_id`, `type`, `status`, `limit`, `cursor`, `include_document_fields`). |
| `POST /v1/knowledge-bases` | `knowledge_base.create` | Asynchronously provision a custom knowledge base (`RAG_PROVISION_ENABLED=true`). Returns `202` + `job_id`. |
| `GET /v1/knowledge-bases/{id}/pipelines` | `document.read` | Discover enabled ingestion pipelines and business document types for a knowledge base. |

### Retrieval & File Discovery

| Method & Path | Required Permission | Description |
| --- | --- | --- |
| `POST /v1/rag/retrieve` | `rag.retrieve` (+ `document.read` for `version_ids`) | Hybrid document evidence retrieval (`retrieval_profile_id: "baseline-v1"`, supports explicit page/slide targeting such as `第23页`) returning citations, scores, and `publication_snapshot`. |
| `POST /v1/rag/retrieve/files` | `rag.retrieve` + `document.read` | Find published files by filename, title, `document_ids`, or typed profile `field_filters`. |

> Note: Legacy `POST /v1/rag/query` is retired (`410 Gone`). Use `POST /v1/rag/retrieve` (or MCP `retrieve`) for evidence retrieval and `POST /v1/mcp/agent` (`ask_agent`) for published QA Bot answers.

### Document Upload, Versions & Original Source

| Method & Path | Required Permission | Description |
| --- | --- | --- |
| `POST /v1/knowledge-bases/{id}/uploads` | `document.write` | Stage a single `multipart/form-data` `file` and obtain a 15-minute `upload_ref` (`ur_...`) for MCP `upload_document` or REST batch ingestion. |
| `POST /v1/knowledge-bases/{id}/documents` | `document.write` | Direct single-file upload (`multipart/form-data`, optional `Idempotency-Key`, `confirm_new_version`; supports multi-sheet `.xlsx` workbooks matching Admin ingestion). Produces a `ready` version after processing. |
| `POST /v1/knowledge-bases/{id}/documents/batch` | `document.write` | Submit 1–10 `{ upload_ref, idempotency_key }` items (total ≤ 500 MB) as a durable ingestion batch. |
| `GET /v1/knowledge-bases/{id}/documents/batch?batch_id=...` | `document.read` | Poll durable batch admission and per-file job statuses. |
| `GET /v1/knowledge-bases/{id}/documents/{docId}` | `document.read` | Get latest and currently published version metadata. |
| `GET /v1/knowledge-bases/{id}/documents/{docId}/versions` | `document.read` | List all immutable versions of a document. |
| `GET /v1/knowledge-bases/{id}/documents/{docId}/versions/{verId}/source` | `document.read` + KB `download_policy` | Stream verified original file bytes (`ETag` = source SHA-256). Use this for files exceeding the 10 MiB MCP `get_document_source` inline cap. |
| `GET /v1/knowledge-bases/{id}/documents/{docId}/versions/{verId}/chunks/{chunkId}` | `document.read` | Read exact chunk excerpt, SHA-256 hash, structural anchor, and 1-based PDF page metadata. |
| `POST /v1/knowledge-bases/{id}/documents/{docId}/versions/{verId}/publish` | `document.publish` | Atomically validate and publish a `ready` version (`{ "confirm": true, "reason": "...", "expected_current_version_id": null }`). |
| `POST /v1/knowledge-bases/{id}/documents/{docId}/versions/{verId}/rollback` | `document.publish` | Restore an `archived` previously published version. |
| `POST /v1/knowledge-bases/{id}/documents/{docId}/versions/{verId}/reprocess` | `document.write` | Queue a new minor version from fixed source bytes (`Idempotency-Key` required). |
| `DELETE /v1/knowledge-bases/{id}/documents/{docId}` | `document.write` + `document.publish` + `knowledge.manage` | Archive (`mode="archive"`, `200`) or queue durable deletion (`mode="delete"`, admin-only on unpublished/unarchived versions, `202`) with explicit `confirm: true` and audit `reason`. |

### Asynchronous Jobs

| Method & Path | Required Permission | Description |
| --- | --- | --- |
| `GET /v1/jobs/{jobId}` | `document.read` / `knowledge_base.create` | Poll provisioning or ingestion job `status`, `stage`, `progress`, and `retryable`. |
| `POST /v1/jobs/{jobId}/retry` | `document.write` | Explicitly retry a failed retryable ingestion job. |
| `POST /v1/jobs/{jobId}/cancel` | `document.write` | Cancel a queued ingestion job still at `received` stage. |

---

## Example: Download an Original Source File with `dw_sys_` Token

```sh
export DATAWORK_ORIGIN=https://datawork.example.com

curl -fSL -o original-document.pdf \
  "$DATAWORK_ORIGIN/v1/knowledge-bases/$KB_ID/documents/$DOC_ID/versions/$VERSION_ID/source" \
  -H "Authorization: Bearer $DATAWORK_SYSTEM_TOKEN"
```

## Example: Two-Step Upload (`upload_ref` → MCP `upload_document`)

Staging requires `RAG_TRUSTED_API_ENABLED=true`, `RAG_INGESTION_ENABLED=true` and live `document.write` in the target library. The upload-reference endpoint accepts user-scoped System MCP OAuth or system tokens. Use a client with secure multipart support. Do not export credentials from a desktop connector. Keep gateway protections in force. Direct REST structured ingestion has its own `RAG_PUBLIC_REST_FILE_INGEST_ENABLED` flag.

1. Stage the file from your backend or automation runner via `POST /v1/knowledge-bases/{id}/uploads` to receive `upload_ref` (`ur_...`, valid 15 minutes).
2. Pass `upload_ref` and an `idempotency_key` to MCP tool `upload_document` (or `upload_documents_batch`).
3. Poll `get_job` until `status = "succeeded"` (`version_status = "ready"`).
4. Call `publish_document_version` with `confirm: true` and `reason` to make the new version live for retrieval.
