# Changelog

Versions of `datawork-agent` are synchronized directly with the DataWork (`baselineRAG`) application release version.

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
