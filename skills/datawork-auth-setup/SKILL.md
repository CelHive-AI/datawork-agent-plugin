---
name: datawork-auth-setup
description: Confirm the DataWork server with the user before MCP setup, OAuth login, reauthorization or switching servers. Guide WorkBuddy users through separate Skills installation, connector trust and enablement. Configure and verify OAuth 2.1, personal or bot token connections and troubleshoot authentication failures.
---

# DataWork MCP authentication and setup

## Step 1 — Confirm the server interactively before connecting

Apply this step to new connections, server changes and every interactive login or reauthorization, including after a 401. Routine requests on an authenticated, unambiguous connection need no new prompt.

1. Inspect local MCP configuration only. Collect candidate names and origins from the request, existing DataWork registrations and `DATAWORK_ORIGIN`. Never print headers, credentials or full configuration. Keep scheme, host and non-default port. Strip the known MCP endpoint suffix from registered URLs. Reject userinfo, unrelated paths, queries and fragments.
2. Use the host's interactive question UI when available, otherwise ask in chat. Use the user's language. Show each candidate with its name and exact origin, allow a new address or cancellation, and warn about plaintext credentials and data when using HTTP. If none are known, ask for an HTTP(S) origin including any port. Echo a newly entered origin for confirmation. Even a single configured server or an address in the initial request requires this prompt.

   > 要连接哪台 DataWork 服务器并启动 OAuth 登录？请选择 datawork-team（https://team.example.com:44100）、输入其他地址或取消。

3. **Wait for an explicit choice or confirmation of the displayed origin.** Until then, do not probe, discover OAuth, change configuration, register a client, invoke MCP tools or launch a browser. If interaction is unavailable, the answer is ambiguous or the user cancels, stop. Never infer approval from history, defaults or silence.
4. Bind this attempt to the confirmed origin and server name. If the target changes, return to this step. Never overwrite a different registration or silently follow a redirect to another origin.

### Preflight after confirmation

If the user selected a different server that already has a valid session, go to Step 5. Otherwise run a single readiness probe before registration or login. Stop on connection failure.

```sh
curl -sS "<DATAWORK_ORIGIN>/v1/health/ready"
```

- For **System MCP** (`/v1/mcp`): verify `mcp_enabled === true` (if an older server omits `mcp_enabled`, fall back to `api_enabled === true`). If `false`, stop and tell the user the instance administrator must enable `RAG_MCP_ENABLED=true`.
- For **Agent Bot MCP** (`/v1/mcp/agent` with `dw_mcp_...`): `/v1/mcp/agent` is independent of `RAG_TRUSTED_API_ENABLED`; proceed as long as the server is reachable (not network/5xx unreachable).

## Step 2 — Choose Authentication Path (Zero-Admin First)

Select the lowest-friction access path for the user's host — **avoid mixing MCP and CLI unnecessarily**:
- **Shell-capable hosts (Claude Code, Codex, Antigravity, GIAWork, CI)**: **Pure-CLI (`dw`)** is a complete standalone mode covering KBs (`--type data`, `--storage-policy`), data source connections & edge tokens (`dw source` via `--secret-env`/`--secret-file`, zero plaintext secrets), multimodal assets (`dw asset`), data-KB SQL (`dw data`), files, and search using only `DATAWORK_ORIGIN` + `DATAWORK_SYSTEM_TOKEN` (or `dw auth login --oauth`), with no MCP Server registration required.
- **Non-shell chat hosts (WorkBuddy, web chat, MCP-only IDEs)**: use Streamable HTTP MCP (`/v1/mcp` or `/v1/mcp/agent`) via the paths below:

1. **Preferred — Standard MCP OAuth 2.1 + PKCE (zero manual token copying, zero admin needed)**:
   - Verify OAuth discovery is active:
     ```sh
     curl -sS "<DATAWORK_ORIGIN>/.well-known/oauth-protected-resource"
     ```
   - Require HTTP 200 and a resource URL matching the confirmed MCP endpoint. Stop and report failed discovery or a mismatch. Do not silently switch servers or credentials.
   - If HTTP `200` and the user's client supports MCP OAuth 2.1 (e.g., Claude Code, Cursor, Codex, VS Code), configure the Streamable HTTP URL `<DATAWORK_ORIGIN>/v1/mcp` **without** any manual `Authorization` header.
   - In WorkBuddy, complete the WorkBuddy steps below before expecting an OAuth prompt.
   - In Codex, for a new, unused name run `codex mcp add <server-name> --url "<DATAWORK_ORIGIN>/v1/mcp"`. This can start OAuth immediately. For an existing unauthenticated OAuth registration, verify its URL matches exactly and run `codex mcp login <server-name>`. Never run both if add already completed login.
   - On first connect, the server returns `401` + `WWW-Authenticate`, and the client automatically registers via `/v1/oauth/register` and opens `<DATAWORK_ORIGIN>/oauth/authorize` in the browser to issue live user-scoped `dw_oat_...` + rotating `dw_ort_...` tokens.
   - After successful OAuth, go directly to Step 5. The token setup scripts in Step 3 do not start interactive OAuth.
2. **Self-Service Personal Token (zero admin needed — for CLI scripts or non-OAuth clients)**:
   - Instruct the user to open `<DATAWORK_ORIGIN>/settings/plugins` (or click their user avatar menu -> **Agent 插件与 MCP 接入**) on **that exact server** and issue a personal `dw_sys_...` token (1–90 days).
3. **Admin-Issued / Agent Bot Token**:
   - Admin user token (`dw_sys_...`): issued at `<DATAWORK_ORIGIN>/admin/plugins` -> routes to `POST <DATAWORK_ORIGIN>/v1/mcp`.
   - Dedicated Bot credential (`dw_mcp_...`): issued at `<DATAWORK_ORIGIN>/admin/connectors` -> routes to `POST <DATAWORK_ORIGIN>/v1/mcp/agent`.

### WorkBuddy — separate Skills and connector setup

1. WorkBuddy currently loads the four `datawork-*` Skill folders independently of MCP. Preserve their names and `SKILL.md` files (macOS user directory `~/.workbuddy-ai/skills/`). Never assume installing the plugin bundle registers a server.
2. After Step 1 and OAuth discovery, merge only the chosen server entry into the custom connector configuration (macOS `~/.workbuddy-ai/mcp.json`). Keep other entries intact. Example for OAuth:

   ```json
   {"mcpServers":{"datawork-system":{"type":"http","url":"https://datawork.example.com/v1/mcp"}}}
   ```

   Use the confirmed URL. Omit headers and tokens. `_datawork_token_env` does not inject a credential.
3. Explicitly prompt the user in their language. For example:

   > 请在「连接器管理 → 右上角自定义连接器」核对刚添加的服务器，点击「信任」，打开启用开关，再点击「连接 / 授权」，在浏览器完成 DataWork 登录。已完成的步骤可以跳过。

4. Wait for user-controlled trust, enablement and OAuth. Never edit approval records, extract tokens, force quit or silently restart WorkBuddy. If missing, check whether the named connector loaded. If connected but tools are missing, refresh tools or use a new conversation without closing the original.
5. Verify with Step 5 in WorkBuddy itself. Report which stage is pending if verification is unavailable. Configuration, client restart or a successful test in another client cannot establish WorkBuddy access.

**Hard Security Rules**:
- Never write any real token into repository files, `mcp.json`, Skills, prompts, or Git history.
- Never reuse a token across two different servers (tokens are bound to the server that issued them).
- Never send `dw_mcp_...` to `/v1/mcp` (returns `400 invalid_context`) or `dw_sys_...`/`dw_oat_...` to `/v1/mcp/agent` (returns `401 unauthorized`).

## Step 3 — Register token-based connections only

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
- **Generic Streamable HTTP JSON** (Cursor / Qoder with verified environment expansion):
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

After authentication, call `health_check` on the confirmed server and report:
- `status`, `mode` (`full` vs `readonly`), `capabilities` (`read`, `provision`, `ingestion`, `batch_ingest`, `data_source_sync`), `instance_version`, and `scope` (`knowledge_base_count`, `permissions_count`).

If present, report `write_diagnostics.disabled_flags` separately from `scope.write_permissions`. A permission count cannot establish a specific grant. A read-only deployment cannot be fixed by reinstalling Skills or refreshing OAuth.

For System MCP with read access, call `list_knowledge_bases(status="active", limit=1)` on that same server to verify reading. Distinguish a successful empty list from a permission failure. Do not write data during verification.

Fast error diagnosis:
- `400 invalid_context` on `/v1/mcp`: token env var missing/not exported to client, or `dw_mcp_` sent to `/v1/mcp`.
- `401 unauthorized`: token expired/revoked, wrong server's token, user deactivated, or `dw_sys_` sent to `/v1/mcp/agent` -> return to Step 1 before reauthorization or requesting a fresh token at `<DATAWORK_ORIGIN>/settings/plugins`.
- `403 forbidden` on `/v1/mcp/agent`: connector `mcp-enabled` toggle is off or `qa_agent` scenario is unpublished.
- `405 Method Not Allowed`: client sent `GET`/`DELETE` instead of Streamable HTTP `POST` with `Accept: application/json, text/event-stream`.
- `503 service_unavailable`: `RAG_MCP_ENABLED=false`, or write tool called on a `readonly` instance.
