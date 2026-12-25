---
name: datawork-file-search
description: Find, browse, sort, paginate, and filter DataWork files by filename, title, tags, dates, numbers, and custom document profile fields, plus inspect file relations and version history. Use whenever the user asks to list files, search documents by tag/metadata/date/party, sort library files, or explore attachments and file versions.
---

# DataWork File Discovery, Tag/Field Filtering & Relations Workflow

Follow this exact sequence so tag and metadata filters never fail with schema or field-key errors.

Before setup, switching servers or starting OAuth (including a 401 retry), follow [datawork-auth-setup](../datawork-auth-setup/SKILL.md). Show the exact server origin and wait for the user's explicit selection before connecting. Resume here only after authentication succeeds. Reuse a valid session for ordinary requests on the same server.

## Step 1 — Discover Document Libraries & Custom Field Schemas First

1. Always call `list_knowledge_bases(status="active", include_document_fields=true)` before constructing any `field_filters`, `include_fields`, or `profile_field` sort.
2. Keep **only** ordinary document knowledge bases (`type` = `default` or `custom`). **Exclude** `faq` and `data` libraries from `knowledge_base_ids`.
3. For each target KB, inspect its `document_fields` array:
   - `key`: exact lowercase snake_case field key (`^[a-z][a-z0-9_]{0,62}$`)
   - `label`: human-readable Chinese/English display label
   - `type`: `text` | `number` | `date` | `tags` | `parties` | `dates`
   - `operators`: server-declared valid operators for this field
   - `allowedValues` (optional): controlled vocabulary / tag enum values

If a target KB has no `document_fields` configured, fall back to filename/title `query` search, zero-query browsing, and `published_at` sorting.

## Step 2 — Filter across libraries

Use `browse_knowledge_tree` with `path_prefix` and `depth` (1–3) to inspect published directories and real facet counts. Prefer flat filters on `retrieve_files` or directly on `retrieve` for broad questions. Discover organization aliases in `organization_vocabularies`. Use only declared fields and values from the authorized scope.

```json
{"path_prefix":"/采购","tags":{"all":["area:上海"]},"filters":[{"field":"amount","operator":"gte","value":1000}]}
```

Check `normalized_filters`, `matched_total`, `facets` and each file's `l0_summary`. Correct unknown terms using `recovery_hint`. Pass the filter to `retrieve` unchanged for content questions spanning more than 20 files. Never truncate the candidate set to the first page of file IDs. See the operator list in `docs/mcp-tools.md`.

### Legacy `field_filters` and custom `include_fields`

Both `field_filters` and `include_fields` are **maps keyed by `knowledge_base_id` UUID** (`{ "<kb_uuid>": [...] }`).

### Exact Operator Rules by Field `type`

| Field `type` | Allowed `operator` | `value` Format | Example |
| --- | --- | --- | --- |
| `tags` | `contains_any` | Non-empty array of 1–30 strings | `{ "field": "tags", "operator": "contains_any", "value": ["重点合同", "已归档"] }` |
| `date` / `dates` | `eq`, `gte`, `lt` | ISO date string `YYYY-MM-DD` | Date range: `[{ "field": "sign_date", "operator": "gte", "value": "2025-01-01" }, { "field": "sign_date", "operator": "lt", "value": "2026-01-01" }]` |
| `text` / `parties` | `eq` | Non-empty string | `{ "field": "counterparty", "operator": "eq", "value": "某某有限公司" }` |
| `number` | `eq` | Numeric string | `{ "field": "amount_cny", "operator": "eq", "value": "1000000" }` |

### Critical `include_fields` Guard (Common Mistake to Avoid)
- Built-in metadata (`file_name`, `document_id`, `version_id`, `source_hash`, `published_at`) is **ALWAYS returned by default**.
- **NEVER** pass built-in metadata keys inside `include_fields`.
- Pass `include_fields` **ONLY** for custom `key`s explicitly returned in `document_fields` by `list_knowledge_bases(include_document_fields=true)`.

## Step 3 — Search, Browse, Sort & Paginate with `retrieve_files`

- **Search by filename/title**:
  ```json
  {
    "query": "年度报告",
    "knowledge_base_ids": ["<kb_uuid>"],
    "limit": 20
  }
  ```
- **Zero-query browse (list all published files in a KB)**: omit `query`, pass `knowledge_base_ids` and `limit` (1–100, default 20).
- **Filter by tags + return custom profile values**:
  ```json
  {
    "knowledge_base_ids": ["<kb_uuid>"],
    "field_filters": {
      "<kb_uuid>": [
        { "field": "<tags_field_key>", "operator": "contains_any", "value": ["<tag>"] }
      ]
    },
    "include_fields": {
      "<kb_uuid>": ["<tags_field_key>", "<date_field_key>"]
    },
    "sort": { "by": "published_at", "direction": "desc", "missing": "last" },
    "limit": 20
  }
  ```
- **Sorting options (`sort`)**:
  - `{ "by": "relevance", "direction": "desc" }` (default)
  - `{ "by": "published_at", "direction": "desc" | "asc", "missing": "last" | "first" }`
  - `{ "by": "profile_field", "field": "<custom_field_key>", "direction": "desc" | "asc", "missing": "last" | "first" }`
- **Pagination**: when `has_more === true`, call `retrieve_files` again with `cursor: "<next_cursor>"` and identical filter/sort arguments.

For terminal-based automation, `dw` exposes full file discovery and reading commands: `dw kb list --include-fields`, `dw tree`, `dw search` (`--limit`, `--cursor`, `--all`, repeated `--include-field`, and `--format json|jsonl|csv`), `dw doc get|versions|outline|read|relations`, `dw evidence`, and `dw download` (`--via rest` for arbitrary file size or `--via mcp` for ≤10 MiB inline verification). Prefer a single page while checking whether the filter is useful, then use `--all` only when the user needs a complete list. JSON output carries counts and continuation state. JSONL and CSV write only file records, with a completion summary on stderr. The CLI refuses to overwrite an existing `-o` path.

## Step 4 — Inspect Relations, Version Lineage & Handoff

- **File Relations**: call `get_file_relations(knowledge_base_id, document_id, version_id?, relation_types?: ["parent", "attachment", "group_member", "manual_relation"], limit?)` to discover parent documents, child attachments, same-group bundles, and manual links. Check `evidence_ready` before querying a related file.
- **Version History**: call `get_document(knowledge_base_id, document_id)` (latest + currently published) or `get_document_versions(knowledge_base_id, document_id)` (full immutable version list, newest first).
- **Deep Content Comparison**: once the target file set is narrowed (up to 20 files), hand off their `version_id`s directly to `retrieve_files_evidence(query, version_ids)` or `retrieve(query, version_ids)` to extract grounded evidence, or call `get_document_source` to download an exact original file.

## Step 5 — Client-Orchestrated Batch Analysis & Grounded Export Playbook

When a user asks to extract structured fields across a filtered set of files (for example, reviewing 20–100 contracts for supplier, amount, sign date, and payment clauses):

1. **Freeze the manifest first**: run `dw search ... --all --format jsonl -o manifest.jsonl` (or paginate `retrieve_files` while verifying a consistent `snapshot_id` / `has_more === false`). Every record pins exact `knowledge_base_id`, `document_id`, `version_id`, and `source_hash`.
2. **Process in bounded batches**:
   - Group `version_id`s in batches of up to 20 for `retrieve_files_evidence(query, version_ids, max_chunks_per_file)`.
   - For files needing section/table context, drill down via `get_document_outline` (L1) → `read_document_chunks` (L2) rather than loading entire binaries into context.
3. **Preserve strict evidence status per cell**:
   - Record `version_id`, `source_hash`, and page/section/sheet locator alongside every extracted value.
   - Explicitly mark `no_evidence` (un-recalled in search—never state as "absent from document"), `conflict` (multiple conflicting clauses), or `permission_denied`/`timeout` (retryable) rather than guessing.
4. **Deliver & optional writeback**: export the final review sheet as CSV/JSONL/Markdown locally; only call `update_document_metadata` when the user explicitly requests writing reviewed fields back to DataWork.
