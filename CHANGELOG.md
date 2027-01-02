# Changelog

Versions of `datawork-agent` are synchronized directly with the DataWork (`baselineRAG`) application release version.

## 1.5.1

- Synchronized plugin package version with DataWork `1.5.1`.
- Added `submit_external_qc_writeback` to System MCP (`POST /v1/mcp`), expanding System MCP to **43 tools** (`9` async cataloging, exemplar retrieval, external QC writeback, and duplicate HITL governance tools) (`#461`).

## 1.5.0

- Synchronized plugin package version with DataWork `1.5.0` GA.
- Added the 6th bundled Skill `datawork-async-catalog` (single shared Skill used by both external Agents and the DataWork server worker for manual Web UI uploads) and updated `datawork-schema-design` for two-level KB-isolated SKOS vocabularies (`#451`, `#452`, `#453`).
- Added `dw-catalog.mjs` and expanded System MCP with 8 cataloging, exemplar-retrieval, and HITL governance tools (`apply_catalog_suggestion`, `rollback_catalog_suggestion`, `list_catalog_review_queue`, `resolve_catalog_review`, `list_pending_catalog_files`, `find_catalog_exemplars`, `list_duplicate_candidates`, `resolve_duplicate_candidate`) (`#451`–`#454`):
  - `dw catalog policy|pending|exemplars|apply|review [--interactive]|approve [--learn-alias]|reject|rollback`
  - `dw vocab export|apply|bind|unbind|clone|confirm|resolve-oov`
  - `dw doc duplicates [--scan] [--threshold 0.3..1] [--interactive]` & `dw doc duplicate-resolve --decision confirm|dismiss [--link-kind supersedes|revision|supplement|related]`
- Raised `dw file upload --wait` default timeout to `600s` with `--wait-timeout <sec>` / `DATAWORK_WAIT_TIMEOUT_SECONDS` (`#447`, `#448`).

## 1.5.0-beta

- Synchronized plugin package version with DataWork `1.5.0-beta`.
- Established **Pure-CLI (`dw`)** as a complete standalone mode for shell-capable hosts (Claude Code, Codex, Antigravity, GIAWork, CI/CD) with zero MCP/CLI mixing required, while keeping Streamable HTTP MCP (`/v1/mcp` & `/v1/mcp/agent`) 100% backward-compatible for non-shell chat hosts (`#434`, `#436`).
- Expanded System MCP (`/v1/mcp`) coverage to **34 tools**, adding `list_data_tables`, `query_data_table` (`#364`), `get_asset_preview` (`#426`), `search_media_segments` (`#426`), and atomic `resolve_asset_access` (`#432`).
- Added **4 new `dw` CLI modules** (`dw-sources.mjs`, `dw-assets.mjs`, `dw-plugins.mjs`, `dw-faq.mjs`) and extended `dw-files.mjs`/`dw-api.mjs`:
  - `dw kb create --type custom|data --storage-policy managed|external_synced|external_reference`, `dw kb get|update|delete|settings get|set`
  - `dw source catalog|list|get|create|update|verify|delete|sync|job|browse|resources|edge-token` (enforcing zero-plaintext `--secret-env`/`--secret-file` credential injection)
  - `dw asset preview [-o <file>] | access [--ttl] | media` and `dw doc read --timecode <start_ms-end_ms>`
  - `dw data tables|query` (multi-sheet/multi-table read-only SQL & structured stats)
  - `dw org list`, redacted `dw model list`, `dw plugin list|get|install|enable|disable|rollback|config|tenant|scope|chart|datadoctor|semantica` (live 3-tier Platform/Enterprise/Member authorization), and `dw faq list|get|add|update|delete`
- Verified standalone staged distribution package end-to-end across 12 Admin UAT scenarios (`npm run uat:admin-plugin`, 12/12 PASS with zero residue).

## 1.4.0-beta

- Synchronized plugin package version with DataWork `1.4.0-beta`.
- Expanded bundled Skills to **5 modular Skills** by adding `datawork-schema-design` (`#400`).
- Expanded System MCP (`/v1/mcp`) coverage to **29 tools**, adding `browse_knowledge_tree`, `get_document_outline` (with `parse_quality` warnings), `read_document_chunks`, `update_document_metadata`, `delete_document`, `link_file_relation`, and `unlink_file_relation` (`#399`, `#416`, `#418`).
- Completed full `dw` CLI file-management lifecycle: `dw kb`, `dw file stage|upload --target-document --confirm-new-version`, `dw ingest --mode sync --confirm-rename --resume`, `dw search --all --format csv|jsonl`, `dw doc metadata|bulk-metadata|link|unlink|archive|delete`, `dw set`, `dw profile status`, `dw download --via rest|mcp`, and explicit `DATAWORK_ALLOW_INSECURE_HTTP=true` opt-in for trusted internal/demo HTTP hosts while preserving strict HTTPS defaults (`#396`, `#397`, `#399`, `#410`, `#415`, `#416`, `#418`).
- Added repeatable live plugin UAT (`scripts/uat-datawork-agent-plugin.mjs`), 6-scenario enterprise file-management UAT (`scripts/uat-file-management-scenarios.mjs`), and 5-scenario hardening/chaos UAT (`scripts/uat-file-management-hardening.mjs`), verified end-to-end against a live demo instance.

## 1.3.0-rc.6

- Add instance-hosted plugin manifest and ZIP/tar.gz package distribution, release SHA-256 validation, explicit update decisions and rollback support (#381).
- Show the connected instance plugin version and update source on Settings and Admin Plugins pages (#381).
- Include optional distribution metadata in System MCP health checks (#381).
- Add scoped `dw.mjs` workflows for Document Profile and Pipeline configuration, backfill, GitOps export, batch ingestion and hash-verified source downloads (#361).
- Extend the existing admin configuration endpoints to use live System MCP user, organization and knowledge-base authorization (#361).

- Synchronized plugin package version with DataWork `1.3.0-rc.6`.
- Document separate WorkBuddy Skills and OAuth connector setup, including trust, the enable switch and verification in the current client (`#377`).
- Explain deployment flags, user grants, secure file staging and worker checks for knowledge-base creation and uploads (`#377`).
- Require explicit server selection before setup, server changes and OAuth login or reauthorization across all four Skills. Reuse valid sessions for ordinary requests (`#376`).
- Expanded bundled Agent Skills from 1 to **4 specialized modular Skills** (`#375`):
  - `datawork-auth-setup`: deterministic zero-friction auth & multi-server setup workflow (OAuth 2.1, self-service personal tokens, exact client commands without flag trial-and-error, multi-port isolation).
  - `datawork-upload-ingest`: end-to-end KB discovery/selection, empty-KB provisioning (`create_knowledge_base`), single/batch `upload_ref` staging & external data-source sync, job polling/retry/cancel, and mandatory explicit publication (`ready` -> `published`).
  - `datawork-knowledge`: grounded Q&A, multi-step low-hit refinement loop, cross-file evidence comparison, exact citation preservation, and policy-enforced source downloads (<=10 MiB inline + REST fallback).
  - `datawork-file-search`: schema-first `list_knowledge_bases(include_document_fields=true)` discovery, exact typed `field_filters` (`tags` `contains_any`, `date` `gte`/`lt`/`eq`, `text`/`number` `eq`), `include_fields` guard, sorting/pagination, and `get_file_relations`.

## 1.3.0-rc.5

- Synchronized plugin package version with DataWork `1.3.0-rc.5`.
- Added **MCP OAuth 2.1 + PKCE** one-click browser authentication (`dw_oat_...`) and user self-service personal token guidance (`/settings/plugins`) so users can connect without IT/admin manual issuance (`#371`).
- Added cross-platform zero-dependency installer `configure-datawork-mcp.mjs` supporting Codex, AGY, Claude Code, and generic JSON across macOS, Linux, and Windows (`#370`).
- Added port-aware `--auto-name` isolation (`host:port` -> `datawork-<host>-<port>`) and a dedicated multi-server / multi-tenant setup guide in `README.md` & `SKILL.md`.
- Added structured capability discovery to System MCP `health_check` (`mode`: `full` | `readonly`, `capabilities`, `instance_version`) and `mcp_enabled` readiness preflight (`#356`, `#370`).

## 1.3.0-rc.4

- Synchronized plugin package version with the main DataWork release version (`1.3.0-rc.4`).
- Generated `.agents/plugins/marketplace.json` in the public distribution repository for native Codex CLI installation (`#340`).
- Added `DATAWORK_MCP_NAME` and `DATAWORK_TOKEN_ENV_VAR` overrides in `configure-codex-system-mcp.sh` for multi-tenant System MCP registrations (`#347`).
- Clarified `retrieve_files` `include_fields` and ordinary document KB constraints across MCP docs and the `datawork-knowledge` skill (`#345`).

## 1.3.0-rc.3

- Synchronized plugin package version with the main DataWork release version (`1.3.0-rc.3`).
- Verified 18/18 live System MCP E2E scenarios against `1.3.0-rc.2-c643f64` (22 tools, explicit page targeting parity `#337`, multi-sheet XLSX cross-sheet zero-delay recall `#339`/`#331`, 8-way concurrency stability `#330`, and immediate token revocation).

## 1.3.0-rc.2

- Synchronized plugin package version with the main DataWork release version (`1.3.0-rc.2`).

## 1.3.0-rc.1

- Synchronized plugin package version with the main DataWork release version (`1.3.0-rc.1`).
- Documented the 22nd System MCP tool (`get_document_source`) with live scope and knowledge-base `download_policy` enforcement (up to 10 MiB inline resource, REST fallback for larger files).
- Updated `datawork-knowledge` Skill instructions to call `get_document_source` (`datawork-system`) or `get_agent_file` (`datawork-agent-bot`) for original source retrieval.
- Added standalone developer documentation (`docs/mcp-tools.md` and `docs/public-api.md`) for automated client configuration and scripting.
- Preserved Unix executable permissions (`100755`) on `configure-codex-system-mcp.sh` during automated mirror publishing.

## 1.0.0

- Initial standalone release of the `datawork-agent` Agent Plugin (Agent Plugins 1.0.0).
- Shipped `datawork-knowledge` Skill, empty `mcp.json` (zero-secret boundary), `configure-codex-system-mcp.sh`, setup guide, and Apache-2.0 `LICENSE`.
- Verified live E2E against DataWork System MCP (`/v1/mcp`) and Agent Bot MCP (`/v1/mcp/agent`) via `agy` CLI and MCP SDK.
