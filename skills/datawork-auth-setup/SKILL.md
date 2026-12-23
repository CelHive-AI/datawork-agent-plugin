---
name: datawork-auth-setup
description: Configure, authenticate, and verify DataWork MCP connections (MCP OAuth 2.1 one-click login, personal self-service tokens, or admin/bot tokens) across single or multi-server environments without trial-and-error. Use whenever connecting a new DataWork server, troubleshooting 400/401/403/503 auth errors, or adding multiple isolated servers/ports.
---

# DataWork Auth & Zero-Friction Setup Workflow

Follow this deterministic decision tree to connect any DataWork server cleanly on the first attempt without guessing CLI flags, endpoints, or auth modes.

## Step 1 — Normalize Target Server Origin & Preflight

1. Obtain the exact server origin (`DATAWORK_ORIGIN`) from the user — including scheme and any non-default port, with **no trailing slash and no path** (examples: `https://datawork.example.com`, `http://host.example.com:44100`).
2. Run a single readiness probe before registering anything:
   ```sh
   curl -sS "<DATAWORK_ORIGIN>/v1/health/ready"
   ```
   - For **System MCP** (`/v1/mcp`): verify `mcp_enabled === true` (if an older server omits `mcp_enabled`, fall back to `api_enabled === true`). If `false`, stop and tell the user the instance administrator must enable `RAG_MCP_ENABLED=true`.
   - For **Agent Bot MCP** (`/v1/mcp/agent` with `dw_mcp_...`): `/v1/mcp/agent` is independent of `RAG_TRUSTED_API_ENABLED`; proceed as long as the server is reachable (not network/5xx unreachable).

## Step 2 — Choose Authentication Path (Zero-Admin First)

Select the lowest-friction auth path supported by the user's client:

1. **Preferred — Standard MCP OAuth 2.1 + PKCE (zero manual token copying, zero admin needed)**:
   - Verify OAuth discovery is active:
     ```sh
     curl -sS "<DATAWORK_ORIGIN>/.well-known/oauth-protected-resource"
     ```
   - If HTTP `200` and the user's client supports MCP OAuth 2.1 (e.g., Claude Code, Cursor, Codex, VS Code), configure the Streamable HTTP URL `<DATAWORK_ORIGIN>/v1/mcp` **without** any manual `Authorization` header.
   - On first connect, the server returns `401` + `WWW-Authenticate`, and the client automatically registers via `/v1/oauth/register` and opens `<DATAWORK_ORIGIN>/oauth/authorize` in the browser to issue live user-scoped `dw_oat_...` + rotating `dw_ort_...` tokens.
2. **Self-Service Personal Token (zero admin needed — for CLI scripts or non-OAuth clients)**:
   - Instruct the user to open `<DATAWORK_ORIGIN>/settings/plugins` (or click their user avatar menu -> **Agent 插件与 MCP 接入**) on **that exact server** and issue a personal `dw_sys_...` token (1–90 days).
3. **Admin-Issued / Agent Bot Token**:
   - Admin user token (`dw_sys_...`): issued at `<DATAWORK_ORIGIN>/admin/plugins` -> routes to `POST <DATAWORK_ORIGIN>/v1/mcp`.
   - Dedicated Bot credential (`dw_mcp_...`): issued at `<DATAWORK_ORIGIN>/admin/connectors` -> routes to `POST <DATAWORK_ORIGIN>/v1/mcp/agent`.

**Hard Security Rules**:
- Never write any real token into repository files, `mcp.json`, Skills, prompts, or Git history.
- Never reuse a token across two different servers (tokens are bound to the server that issued them).
- Never send `dw_mcp_...` to `/v1/mcp` (returns `400 invalid_context`) or `dw_sys_...`/`dw_oat_...` to `/v1/mcp/agent` (returns `401 unauthorized`).

## Step 3 — Register Without CLI Trial-and-Error

### Option A: Unified Cross-Platform Installer (Recommended — macOS / Linux / Windows)
With `DATAWORK_ORIGIN` and token env var set in the shell:
```sh
node ./configure-datawork-mcp.mjs --origin "$DATAWORK_ORIGIN" --auto-name --verify --json
```
- Auto-detects `codex` / `agy` / `claude` (or outputs safe JSON), routes `dw_sys_`/`dw_oat_` -> `/v1/mcp` and `dw_mcp_` -> `/v1/mcp/agent`, derives non-colliding names, runs preflight, and verifies `health_check`.
- Pass `--name datawork-<alias>` when the user wants a memorable business alias.
- Pass `--client agy --install-plugin` on Antigravity CLI to install local Skills at the same time.

### Option B: Exact Native Client Commands (Do NOT Invent Flags)
- **Codex CLI** (stores env var name only — never writes plaintext to disk):
  ```sh
  codex mcp add <server-name> --url "<DATAWORK_ORIGIN><endpoint-path>" --bearer-token-env-var <TOKEN_ENV_VAR>
  ```
- **Antigravity CLI (`agy`)** (**flags MUST precede `<server-name>`; NEVER pass `--transport` or `--url`**):
  ```sh
  agy mcp add --header "Authorization: Bearer $<TOKEN_ENV_VAR>" <server-name> "<DATAWORK_ORIGIN><endpoint-path>"
  ```
- **Claude Code CLI**:
  ```sh
  claude mcp add --transport http <server-name> "<DATAWORK_ORIGIN><endpoint-path>" --header "Authorization: Bearer $<TOKEN_ENV_VAR>"
  ```
- **Generic Streamable HTTP JSON** (Cursor / WorkBuddy / Qoder):
  ```json
  {
    "mcpServers": {
      "<server-name>": {
        "type": "http",
        "url": "<DATAWORK_ORIGIN><endpoint-path>",
        "headers": {
          "Authorization": "Bearer ${<TOKEN_ENV_VAR>}"
        }
      }
    }
  }
  ```

## Step 4 — Multi-Server & Same-Host Multi-Port Isolation

When connecting more than one DataWork server on the same machine:
- **Never overwrite** an existing server entry.
- Use `--auto-name` which derives collision-free names automatically:
  - Different subdomains (`https://tenant-a.example.com`) -> `datawork-tenant-a` / `DATAWORK_TENANT_A_TOKEN`
  - Same host with non-default ports (`http://host.example.com:44100` vs `:44101`) -> `datawork-host-44100` / `datawork-host-44101` and separate env vars `DATAWORK_HOST_44100_TOKEN` / `DATAWORK_HOST_44101_TOKEN`
  - Or pass an explicit `--name datawork-<alias>` + `--token-env DATAWORK_<ALIAS>_TOKEN`.

## Step 5 — Mandatory Post-Setup Verification & Error Triage

Immediately after registration, call `health_check` on the newly configured server and report:
- `status`, `mode` (`full` vs `readonly`), `capabilities` (`read`, `provision`, `ingestion`, `batch_ingest`, `data_source_sync`), `instance_version`, and `scope` (`knowledge_base_count`, `permissions_count`).

Fast error diagnosis:
- `400 invalid_context` on `/v1/mcp`: token env var missing/not exported to client, or `dw_mcp_` sent to `/v1/mcp`.
- `401 unauthorized`: token expired/revoked, wrong server's token, user deactivated, or `dw_sys_` sent to `/v1/mcp/agent` -> re-auth via OAuth or issue a fresh token at `<DATAWORK_ORIGIN>/settings/plugins`.
- `403 forbidden` on `/v1/mcp/agent`: connector `mcp-enabled` toggle is off or `qa_agent` scenario is unpublished.
- `405 Method Not Allowed`: client sent `GET`/`DELETE` instead of Streamable HTTP `POST` with `Accept: application/json, text/event-stream`.
- `503 service_unavailable`: `RAG_MCP_ENABLED=false`, or write tool called on a `readonly` instance.
