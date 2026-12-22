#!/usr/bin/env bash
set -euo pipefail

if ! command -v codex >/dev/null 2>&1; then
  printf '%s\n' 'Codex CLI was not found in PATH.' >&2
  exit 127
fi

mcp_name="${DATAWORK_MCP_NAME:-datawork-system}"
token_env_var="${DATAWORK_TOKEN_ENV_VAR:-DATAWORK_SYSTEM_TOKEN}"

if [[ ! "$mcp_name" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]; then
  printf 'Invalid DATAWORK_MCP_NAME "%s". Use letters, digits, ".", "_" or "-".\n' "$mcp_name" >&2
  exit 2
fi

if [[ ! "$token_env_var" =~ ^[A-Z_][A-Z0-9_]*$ ]]; then
  printf 'Invalid DATAWORK_TOKEN_ENV_VAR "%s". Use an uppercase environment variable name.\n' "$token_env_var" >&2
  exit 2
fi

if [[ -z "${!token_env_var:-}" ]]; then
  printf 'Set %s in this shell using your secret manager before configuring Codex.\n' "$token_env_var" >&2
  exit 2
fi

if [[ -z "${DATAWORK_ORIGIN:-}" ]]; then
  printf '%s\n' 'Set DATAWORK_ORIGIN (for example https://datawork.example.com) before configuring Codex.' >&2
  exit 2
fi

origin="${DATAWORK_ORIGIN%/}"
if [[ ! "$origin" =~ ^https?://[^/[:space:]]+$ ]]; then
  printf '%s\n' 'DATAWORK_ORIGIN must be an HTTP or HTTPS origin without a path.' >&2
  exit 2
fi

if codex mcp get "$mcp_name" >/dev/null 2>&1; then
  printf 'Codex already has a %s MCP server. It was left unchanged.\n' "$mcp_name" >&2
  exit 3
fi

codex mcp add "$mcp_name" \
  --url "$origin/v1/mcp" \
  --bearer-token-env-var "$token_env_var"
codex mcp get "$mcp_name"
