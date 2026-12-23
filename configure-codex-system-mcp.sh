#!/usr/bin/env bash
set -euo pipefail

auto_name="false"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --auto-name)
      auto_name="true"
      shift
      ;;
    -h|--help)
      cat <<'EOF'
Usage: ./configure-codex-system-mcp.sh [--auto-name]

Registers a DataWork Streamable HTTP MCP server in Codex CLI without writing
plaintext tokens to disk.

Environment variables:
  DATAWORK_ORIGIN         Required. HTTP or HTTPS origin without path (e.g. https://datawork.example.com)
  DATAWORK_SYSTEM_TOKEN   User-scoped System MCP token (dw_sys_...) -> /v1/mcp
  DATAWORK_AGENT_BOT_TOKEN Optional Agent Bot token (dw_mcp_...) -> /v1/mcp/agent
  DATAWORK_MCP_NAME       Optional server name override (default: datawork-system / datawork-agent-bot)
  DATAWORK_TOKEN_ENV_VAR  Optional token env var name override

Options:
  --auto-name             Derive an isolated server name and optional env var
                          from DATAWORK_ORIGIN host (e.g. https://tenant-a.example.com
                          -> datawork-tenant-a / DATAWORK_TENANT_A_TOKEN).
EOF
      exit 0
      ;;
    *)
      printf 'Unknown argument: %s (use --help for usage).\n' "$1" >&2
      exit 2
      ;;
  esac
done

if ! command -v codex >/dev/null 2>&1; then
  printf '%s\n' 'Codex CLI was not found in PATH.' >&2
  exit 127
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

derive_host_slug() {
  local raw_origin="$1"
  local scheme="${raw_origin%%://*}"
  local host_port="${raw_origin#*://}"
  local host="${host_port%%:*}"
  local port=""
  if [[ "$host_port" == *:* ]]; then
    port="${host_port##*:}"
  fi
  local label
  if [[ "$host" =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
    label="${host//./-}"
  else
    label="${host%%.*}"
  fi
  if [[ -n "$port" ]]; then
    if ! { [[ "$scheme" == "http" && "$port" == "80" ]] || [[ "$scheme" == "https" && "$port" == "443" ]]; }; then
      label="${label}-${port}"
    fi
  fi
  local slug
  slug="$(printf '%s' "$label" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9-]+/-/g; s/^-+//; s/-+$//')"
  [[ -n "$slug" ]] || slug="instance"
  printf '%s' "${slug:0:40}"
}

host_slug="$(derive_host_slug "$origin")"
host_env_slug="$(printf '%s' "$host_slug" | tr '[:lower:]-' '[:upper:]_')"

token_env_var="${DATAWORK_TOKEN_ENV_VAR:-}"
if [[ -z "$token_env_var" ]]; then
  if [[ "$auto_name" == "true" ]]; then
    candidate_env="DATAWORK_${host_env_slug}_TOKEN"
    if [[ -n "${!candidate_env:-}" ]]; then
      token_env_var="$candidate_env"
    elif [[ -n "${DATAWORK_SYSTEM_TOKEN:-}" ]]; then
      token_env_var="DATAWORK_SYSTEM_TOKEN"
    elif [[ -n "${DATAWORK_AGENT_BOT_TOKEN:-}" ]]; then
      token_env_var="DATAWORK_AGENT_BOT_TOKEN"
    else
      token_env_var="$candidate_env"
    fi
  elif [[ -n "${DATAWORK_SYSTEM_TOKEN:-}" ]]; then
    token_env_var="DATAWORK_SYSTEM_TOKEN"
  elif [[ -n "${DATAWORK_AGENT_BOT_TOKEN:-}" ]]; then
    token_env_var="DATAWORK_AGENT_BOT_TOKEN"
  else
    token_env_var="DATAWORK_SYSTEM_TOKEN"
  fi
fi

if [[ ! "$token_env_var" =~ ^[A-Z_][A-Z0-9_]*$ ]]; then
  printf 'Invalid DATAWORK_TOKEN_ENV_VAR "%s". Use an uppercase environment variable name.\n' "$token_env_var" >&2
  exit 2
fi

token_value="${!token_env_var:-}"
if [[ -z "$token_value" ]]; then
  printf 'Set %s in this shell using your secret manager before configuring Codex.\n' "$token_env_var" >&2
  exit 2
fi

endpoint_path="/v1/mcp"
default_mcp_name="datawork-system"
if [[ "$token_value" == dw_mcp_* ]]; then
  endpoint_path="/v1/mcp/agent"
  default_mcp_name="datawork-agent-bot"
fi

mcp_name="${DATAWORK_MCP_NAME:-}"
if [[ -z "$mcp_name" ]]; then
  if [[ "$auto_name" == "true" ]]; then
    if [[ "$endpoint_path" == "/v1/mcp/agent" ]]; then
      mcp_name="datawork-${host_slug}-bot"
    else
      mcp_name="datawork-${host_slug}"
    fi
  else
    mcp_name="$default_mcp_name"
  fi
fi

if [[ ! "$mcp_name" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ ]]; then
  printf 'Invalid DATAWORK_MCP_NAME "%s". Use letters, digits, ".", "_" or "-".\n' "$mcp_name" >&2
  exit 2
fi

if codex mcp get "$mcp_name" >/dev/null 2>&1; then
  printf 'Codex already has a %s MCP server. It was left unchanged.\n' "$mcp_name" >&2
  printf 'Tip: re-run with --auto-name or set DATAWORK_MCP_NAME=datawork-%s to register an isolated instance.\n' "$host_slug" >&2
  exit 3
fi

codex mcp add "$mcp_name" \
  --url "${origin}${endpoint_path}" \
  --bearer-token-env-var "$token_env_var"
codex mcp get "$mcp_name"
