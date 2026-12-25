#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SUPPORTED_CLIENTS = new Set(['auto', 'codex', 'agy', 'claude', 'json'])

function printUsage() {
  console.log(`Usage: node configure-datawork-mcp.mjs [options]

Cross-platform, zero-dependency DataWork MCP installer for Codex, Antigravity (agy),
Claude Code, and generic Streamable HTTP MCP JSON clients.

Options:
  --check-update | --update | --rollback  Check, explicitly install (--yes), or restore
  --source auto|instance|public           Prefer the instance unless public is selected
  --skip-version | --later | --changelog  Save a decision or read release notes
  --client <auto|codex|agy|claude|json>  Target client (default: auto)
  --origin <url>                         DataWork origin (or set DATAWORK_ORIGIN)
  --name <server-name>                   Override MCP server name (or DATAWORK_MCP_NAME)
  --token-env <ENV_VAR>                  Override token env var name (or DATAWORK_TOKEN_ENV_VAR)
  --auto-name                            Derive isolated host slug (datawork-<slug> / DATAWORK_<SLUG>_TOKEN)
  --install-plugin                       Also install local plugin package (agy plugin install)
  --skip-preflight                       Skip GET /v1/health/ready probe before registering
  --verify                               Call MCP health_check after registering
  --dry-run                              Validate and print planned action without modifying client config
  --json                                 Output machine-readable JSON summary
  -h, --help                             Show this help

Environment variables:
  DATAWORK_ORIGIN                        Required HTTP(S) origin without path (unless --origin is passed)
  DATAWORK_SYSTEM_TOKEN                  User System MCP token (dw_sys_... or dw_oat_...) -> /v1/mcp
  DATAWORK_AGENT_BOT_TOKEN               Dedicated Agent Bot token (dw_mcp_...) -> /v1/mcp/agent
  DATAWORK_MCP_NAME                      Optional server name override
  DATAWORK_TOKEN_ENV_VAR                 Optional token environment variable name override
`)
}

export function deriveHostSlug(rawOrigin) {
  const parsed = new URL(rawOrigin)
  const host = parsed.hostname
  const isIpv4 = /^[0-9]+(\.[0-9]+){3}$/.test(host)
  const label = isIpv4 ? host.replace(/\./g, '-') : (host.split('.')[0] ?? '')
  const isNonDefaultPort =
    Boolean(parsed.port) &&
    !((parsed.protocol === 'http:' && parsed.port === '80') || (parsed.protocol === 'https:' && parsed.port === '443'))
  const rawSlug = isNonDefaultPort ? `${label}-${parsed.port}` : label
  const slug = rawSlug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug || 'instance'
}

export function deriveTokenEnvVar(hostSlug) {
  const normalized = hostSlug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return `DATAWORK_${normalized || 'INSTANCE'}_TOKEN`
}

export function normalizeOrigin(rawOrigin) {
  const trimmed = String(rawOrigin ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) {
    throw new Error('Set DATAWORK_ORIGIN (or pass --origin https://datawork.example.com) before configuring.')
  }
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('DATAWORK_ORIGIN must be a valid HTTP or HTTPS origin without a path.')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('DATAWORK_ORIGIN must be an HTTP or HTTPS origin without a path, query, or hash.')
  }
  return parsed.origin
}

export function parseArgs(argv) {
  const options = {
    client: 'auto',
    origin: '',
    name: '',
    tokenEnv: '',
    autoName: false,
    installPlugin: false,
    skipPreflight: false,
    verify: false,
    dryRun: false,
    json: false,
    help: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      options.help = true
    } else if (arg === '--auto-name') {
      options.autoName = true
    } else if (arg === '--install-plugin') {
      options.installPlugin = true
    } else if (arg === '--skip-preflight') {
      options.skipPreflight = true
    } else if (arg === '--verify') {
      options.verify = true
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--client' && argv[i + 1]) {
      options.client = argv[++i].trim().toLowerCase()
    } else if (arg === '--origin' && argv[i + 1]) {
      options.origin = argv[++i]
    } else if (arg === '--name' && argv[i + 1]) {
      options.name = argv[++i].trim()
    } else if (arg === '--token-env' && argv[i + 1]) {
      options.tokenEnv = argv[++i].trim()
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg} (use --help for usage).`)
    }
  }
  if (!SUPPORTED_CLIENTS.has(options.client)) {
    throw new Error(`Unsupported --client "${options.client}". Expected one of: auto, codex, agy, claude, json.`)
  }
  return options
}

export function resolvePlan(options, env = process.env) {
  const origin = normalizeOrigin(options.origin || env.DATAWORK_ORIGIN)
  const hostSlug = deriveHostSlug(origin)
  const hostEnvVar = deriveTokenEnvVar(hostSlug)

  let tokenEnvVar = options.tokenEnv || env.DATAWORK_TOKEN_ENV_VAR || ''
  if (!tokenEnvVar) {
    if (options.autoName) {
      if (env[hostEnvVar]) tokenEnvVar = hostEnvVar
      else if (env.DATAWORK_SYSTEM_TOKEN) tokenEnvVar = 'DATAWORK_SYSTEM_TOKEN'
      else if (env.DATAWORK_AGENT_BOT_TOKEN) tokenEnvVar = 'DATAWORK_AGENT_BOT_TOKEN'
      else tokenEnvVar = hostEnvVar
    } else if (env.DATAWORK_SYSTEM_TOKEN) {
      tokenEnvVar = 'DATAWORK_SYSTEM_TOKEN'
    } else if (env.DATAWORK_AGENT_BOT_TOKEN) {
      tokenEnvVar = 'DATAWORK_AGENT_BOT_TOKEN'
    } else {
      tokenEnvVar = 'DATAWORK_SYSTEM_TOKEN'
    }
  }

  if (!/^[A-Z_][A-Z0-9_]*$/.test(tokenEnvVar)) {
    throw new Error(`Invalid token environment variable name "${tokenEnvVar}". Use uppercase letters, digits, and "_".`)
  }

  const tokenValue = String(env[tokenEnvVar] ?? '').trim()
  if (!tokenValue && options.client !== 'json') {
    throw new Error(`Set ${tokenEnvVar} in your environment before running this installer.`)
  }

  const isBotToken = tokenValue.startsWith('dw_mcp_')
  const endpointPath = isBotToken ? '/v1/mcp/agent' : '/v1/mcp'
  const endpointType = isBotToken ? 'agent-bot' : 'system'
  const defaultName = isBotToken ? 'datawork-agent-bot' : 'datawork-system'

  let serverName = options.name || env.DATAWORK_MCP_NAME || ''
  if (!serverName) {
    if (options.autoName) {
      serverName = isBotToken ? `datawork-${hostSlug}-bot` : `datawork-${hostSlug}`
    } else {
      serverName = defaultName
    }
  }

  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(serverName)) {
    throw new Error(`Invalid server name "${serverName}". Use letters, digits, ".", "_" or "-".`)
  }

  return {
    origin,
    hostSlug,
    endpointPath,
    endpointType,
    endpointUrl: `${origin}${endpointPath}`,
    serverName,
    tokenEnvVar,
    tokenValue
  }
}

function commandExists(cmd) {
  const probe = spawnSync(cmd, ['--version'], { stdio: 'ignore' })
  return probe.error?.code !== 'ENOENT'
}

export function detectClient(requestedClient, existsFn = commandExists) {
  if (requestedClient !== 'auto') return requestedClient
  for (const candidate of ['codex', 'agy', 'claude']) {
    if (existsFn(candidate)) return candidate
  }
  return 'json'
}

export function buildClientRegistration(client, plan) {
  if (client === 'codex') {
    return {
      command: 'codex',
      args: ['mcp', 'add', plan.serverName, '--url', plan.endpointUrl, '--bearer-token-env-var', plan.tokenEnvVar],
      redactedDisplay: `codex mcp add ${plan.serverName} --url ${plan.endpointUrl} --bearer-token-env-var ${plan.tokenEnvVar}`,
      tokenStorage: 'env-var-reference'
    }
  }
  if (client === 'agy') {
    return {
      command: 'agy',
      args: ['mcp', 'add', '--header', `Authorization: Bearer ${plan.tokenValue}`, plan.serverName, plan.endpointUrl],
      redactedDisplay: `agy mcp add --header "Authorization: Bearer \${${plan.tokenEnvVar}}" ${plan.serverName} ${plan.endpointUrl}`,
      tokenStorage: 'client-local-config'
    }
  }
  if (client === 'claude') {
    return {
      command: 'claude',
      args: ['mcp', 'add', '--transport', 'http', plan.serverName, plan.endpointUrl, '--header', `Authorization: Bearer ${plan.tokenValue}`],
      redactedDisplay: `claude mcp add --transport http ${plan.serverName} ${plan.endpointUrl} --header "Authorization: Bearer \${${plan.tokenEnvVar}}"`,
      tokenStorage: 'client-local-config'
    }
  }
  const jsonConfig = {
    mcpServers: {
      [plan.serverName]: {
        type: 'http',
        url: plan.endpointUrl,
        headers: {
          Authorization: `Bearer \${${plan.tokenEnvVar}}`
        }
      }
    }
  }
  return {
    command: null,
    args: [],
    redactedDisplay: JSON.stringify(jsonConfig, null, 2),
    jsonConfig,
    tokenStorage: 'env-var-placeholder'
  }
}

export async function runPreflight(plan, fetchImpl = fetch) {
  const readyUrl = `${plan.origin}/v1/health/ready`
  const response = await fetchImpl(readyUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' }
  })
  let payload = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (plan.endpointType === 'system') {
    const hasMcpFlag = payload && typeof payload.mcp_enabled === 'boolean'
    const enabled = hasMcpFlag ? payload.mcp_enabled : Boolean(payload?.api_enabled)
    if (!enabled) {
      throw new Error(
        `Instance ${plan.origin} reported System MCP disabled at /v1/health/ready (HTTP ${response.status}). Ask your administrator to enable RAG_MCP_ENABLED=true.`
      )
    }
  } else if (response.status >= 500 && !payload) {
    throw new Error(`Instance ${plan.origin} is unreachable (HTTP ${response.status}).`)
  }
  return {
    url: readyUrl,
    httpStatus: response.status,
    status: payload?.status ?? null,
    api_enabled: payload?.api_enabled ?? null,
    mcp_enabled: payload?.mcp_enabled ?? null
  }
}

export async function verifyMcpHealthCheck(plan, fetchImpl = fetch) {
  const response = await fetchImpl(plan.endpointUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${plan.tokenValue}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'health_check', arguments: {} }
    })
  })
  const raw = await response.text()
  if (!response.ok) {
    throw new Error(`MCP health_check failed with HTTP ${response.status} at ${plan.endpointUrl}.`)
  }
  let parsed = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    const dataLine = raw.split('\n').find((line) => line.startsWith('data: '))
    if (dataLine) parsed = JSON.parse(dataLine.slice(6))
  }
  const structured = parsed?.result?.structuredContent ?? null
  if (parsed?.result?.isError) {
    throw new Error(`MCP health_check returned error: ${JSON.stringify(structured ?? parsed.result)}`)
  }
  return {
    httpStatus: response.status,
    status: structured?.status ?? 'ok',
    mode: structured?.mode ?? null,
    capabilities: structured?.capabilities ?? null,
    instance_version: structured?.instance_version ?? null
  }
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.some(arg => ['--check-update', '--update', '--rollback', '--skip-version', '--later', '--changelog'].includes(arg))) {
    const { updatePlugin } = await import('./update-plugin.mjs')
    console.log(JSON.stringify(await updatePlugin(argv), null, 2))
    return
  }
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printUsage()
    return
  }

  const plan = resolvePlan(options, process.env)
  const client = detectClient(options.client)
  const registration = buildClientRegistration(client, plan)

  let preflight = null
  if (!options.skipPreflight && !options.dryRun) {
    preflight = await runPreflight(plan)
  }

  const pluginDir = path.dirname(fileURLToPath(import.meta.url))
  let applied = false

  if (!options.dryRun && registration.command) {
    if (client === 'codex') {
      const existing = spawnSync('codex', ['mcp', 'get', plan.serverName], { stdio: 'ignore' })
      if (existing.status === 0) {
        throw new Error(
          `Codex already has an MCP server named "${plan.serverName}". Left unchanged; re-run with --auto-name or --name datawork-${plan.hostSlug}.`
        )
      }
    }
    if (client === 'agy' && options.installPlugin) {
      const installRes = spawnSync('agy', ['plugin', 'install', pluginDir], { encoding: 'utf8' })
      if (installRes.status !== 0) {
        throw new Error(`agy plugin install failed: ${(installRes.stderr || installRes.stdout || '').trim()}`)
      }
    }
    const execRes = spawnSync(registration.command, registration.args, { encoding: 'utf8' })
    if (execRes.status !== 0) {
      throw new Error(`${registration.command} mcp add failed: ${(execRes.stderr || execRes.stdout || '').trim()}`)
    }
    applied = true
  }

  let health = null
  if (options.verify && !options.dryRun && plan.tokenValue) {
    health = await verifyMcpHealthCheck(plan)
  }

  const summary = {
    ok: true,
    client,
    dryRun: options.dryRun,
    applied,
    serverName: plan.serverName,
    endpointType: plan.endpointType,
    endpointUrl: plan.endpointUrl,
    tokenEnvVar: plan.tokenEnvVar,
    tokenStorage: registration.tokenStorage,
    command: registration.redactedDisplay,
    preflight,
    health
  }

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    if (client === 'json') {
      console.log(registration.redactedDisplay)
    } else {
      console.log(`[datawork-agent] ${options.dryRun ? 'Dry run' : 'Configured'} ${client} MCP server "${plan.serverName}" -> ${plan.endpointUrl}`)
      console.log(`Command: ${registration.redactedDisplay}`)
      if (health) {
        console.log(`Verified health_check: status=${health.status} mode=${health.mode ?? 'n/a'} version=${health.instance_version ?? 'n/a'}`)
      }
    }
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
