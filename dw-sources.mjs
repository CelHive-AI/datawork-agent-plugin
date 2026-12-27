import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { uuid } from './dw-ingest.mjs'
import { directoryPath } from './dw-manifest.mjs'

const CONNECTOR_TYPES = new Set([
  'dingtalk_wiki',
  'feishu_wiki',
  's3_compatible',
  'nas_smb',
  'nas_nfs',
  'edge_fs'
])

const STORAGE_MODES = new Set(['managed_blob', 'external_reference'])
const DELETION_POLICIES = new Set(['keep_and_mark', 'auto_archive', 'immediate_revoke'])
const CONNECTION_STATUSES = new Set(['configured', 'active', 'paused'])
const SYNC_MODES = new Set(['incremental', 'full', 'reconcile'])

function requireUuid(value, label) {
  if (!value || !uuid.test(value)) throw Error(`A valid ${label} UUID is required`)
  return value
}

async function parseJsonOption(inlineValue, filePath, label) {
  if (inlineValue !== undefined && filePath !== undefined) {
    throw Error(`Specify either --${label} or --${label}-file, not both`)
  }
  if (filePath !== undefined) {
    const raw = await readFile(resolve(filePath), 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Error(`--${label}-file must contain a JSON object`)
    }
    return parsed
  }
  if (inlineValue !== undefined) {
    const parsed = JSON.parse(inlineValue)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Error(`--${label} must be a JSON object`)
    }
    return parsed
  }
  return undefined
}

/**
 * Load connector credentials strictly from environment variable references (`--secret-env key=ENV_VAR`)
 * or a local JSON file (`--secret-file <path>`). Raw plaintext secrets on CLI flags are explicitly
 * rejected so credentials never enter shell history or LLM tool transcripts.
 */
export async function loadSecretsFromOptions(options, env = process.env) {
  if (options.secret !== undefined) {
    throw Error(
      'Raw plaintext --secret flags are forbidden to keep credentials out of shell history and LLM context. ' +
      'Use --secret-env key=ENV_VAR or --secret-file <path> instead.'
    )
  }
  const secrets = {}
  if (options['secret-file']) {
    const raw = await readFile(resolve(options['secret-file']), 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Error('--secret-file must contain a flat JSON object of string key/value pairs')
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== 'string') throw Error(`Secret value for "${k}" in --secret-file must be a string`)
      secrets[k] = v
    }
  }
  for (const entry of options['secret-env'] ?? []) {
    const idx = String(entry).indexOf('=')
    if (idx < 1 || idx === String(entry).length - 1) {
      throw Error(`Invalid --secret-env "${entry}"; expected key=ENV_VAR_NAME`)
    }
    const secretKey = String(entry).slice(0, idx).trim()
    const envName = String(entry).slice(idx + 1).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) {
      throw Error(`Invalid environment variable name "${envName}" in --secret-env; pass an env var name, not a literal secret`)
    }
    const envVal = env[envName]
    if (typeof envVal !== 'string' || envVal.length === 0) {
      throw Error(`Environment variable "${envName}" referenced by --secret-env ${secretKey}=${envName} is not set`)
    }
    secrets[secretKey] = envVal
  }
  return Object.keys(secrets).length > 0 ? secrets : undefined
}

export async function handleSourceCommand(client, sub, args, options, env = process.env) {
  if (sub === 'catalog') {
    return client.get('data-sources/catalog')
  }

  if (sub === 'list') {
    const params = new URLSearchParams()
    if (options.type) {
      if (!CONNECTOR_TYPES.has(options.type)) {
        throw Error(`Unsupported --type "${options.type}". Allowed: ${[...CONNECTOR_TYPES].join(', ')}`)
      }
      params.set('connector_type', options.type)
    }
    if (options.kb) {
      params.set('knowledge_base_id', requireUuid(options.kb, '--kb'))
    }
    if (options.limit) {
      const n = Number(options.limit)
      if (!Number.isInteger(n) || n < 1 || n > 100) throw Error('--limit must be an integer from 1 to 100')
      params.set('limit', String(n))
    }
    const qs = params.toString()
    return client.get(`data-sources/connections${qs ? `?${qs}` : ''}`)
  }

  if (sub === 'get') {
    const [id] = args
    requireUuid(id, 'connection_id')
    return client.get(`data-sources/connections/${id}`)
  }

  if (sub === 'create') {
    const name = options.name || args[0]
    if (!name) throw Error('Use dw source create --name <name> --type <connector_type> --kb <kb-uuid> [...]')
    if (!options.type || !CONNECTOR_TYPES.has(options.type)) {
      throw Error(`Use --type with one of: ${[...CONNECTOR_TYPES].join(', ')}`)
    }
    const kb = requireUuid(options.kb, '--kb')
    if (options['storage-mode'] && !STORAGE_MODES.has(options['storage-mode'])) {
      throw Error('Use --storage-mode managed_blob|external_reference')
    }
    if (options['deletion-policy'] && !DELETION_POLICIES.has(options['deletion-policy'])) {
      throw Error('Use --deletion-policy keep_and_mark|auto_archive|immediate_revoke')
    }
    const config = await parseJsonOption(options.config, options['config-file'], 'config')
    const scope_config = await parseJsonOption(options.scope, undefined, 'scope')
    const proxy_policy = await parseJsonOption(options['proxy-policy'], undefined, 'proxy-policy')
    const secrets = await loadSecretsFromOptions(options, env)

    const payload = {
      name,
      connector_type: options.type,
      knowledge_base_id: kb,
      ...(options['storage-mode'] ? { storage_mode: options['storage-mode'] } : {}),
      ...(options['storage-pool'] !== undefined ? { storage_pool_id: options['storage-pool'] } : {}),
      ...(options['mount-path'] ? { mount_path: directoryPath(options['mount-path']) } : {}),
      ...(options['deletion-policy'] ? { deletion_policy: options['deletion-policy'] } : {}),
      ...(config ? { config } : {}),
      ...(scope_config ? { scope_config } : {}),
      ...(proxy_policy ? { proxy_policy } : {}),
      ...(secrets ? { secrets } : {})
    }
    return client.send('data-sources/connections', payload)
  }

  if (sub === 'update') {
    const [id] = args
    requireUuid(id, 'connection_id')
    if (options.status && !CONNECTION_STATUSES.has(options.status)) {
      throw Error('Use --status configured|active|paused')
    }
    if (options['deletion-policy'] && !DELETION_POLICIES.has(options['deletion-policy'])) {
      throw Error('Use --deletion-policy keep_and_mark|auto_archive|immediate_revoke')
    }
    const config = await parseJsonOption(options.config, options['config-file'], 'config')
    const scope_config = await parseJsonOption(options.scope, undefined, 'scope')
    const proxy_policy = await parseJsonOption(options['proxy-policy'], undefined, 'proxy-policy')
    const secrets = await loadSecretsFromOptions(options, env)

    const payload = {
      ...(options.name ? { name: options.name } : {}),
      ...(options.status ? { status: options.status } : {}),
      ...(options['storage-pool'] !== undefined ? { storage_pool_id: options['storage-pool'] } : {}),
      ...(options['mount-path'] ? { mount_path: directoryPath(options['mount-path']) } : {}),
      ...(options['deletion-policy'] ? { deletion_policy: options['deletion-policy'] } : {}),
      ...(config ? { config } : {}),
      ...(scope_config ? { scope_config } : {}),
      ...(proxy_policy ? { proxy_policy } : {}),
      ...(secrets ? { secrets } : {})
    }
    if (!Object.keys(payload).length) {
      throw Error('Provide at least one field to update (--name, --status, --mount-path, --storage-pool, --deletion-policy, --config, --scope, --proxy-policy, --secret-env, --secret-file)')
    }
    return client.patch(`data-sources/connections/${id}`, payload)
  }

  if (sub === 'verify') {
    const [id] = args
    requireUuid(id, 'connection_id')
    return client.send(`data-sources/connections/${id}/verify`, {})
  }

  if (sub === 'delete') {
    const [id] = args
    requireUuid(id, 'connection_id')
    if (!options.confirm) throw Error('dw source delete requires --confirm')
    return client.del(`data-sources/connections/${id}`)
  }

  if (sub === 'sync') {
    const [id] = args
    requireUuid(id, 'connection_id')
    const kb = requireUuid(options.kb, '--kb')
    const mode = options.mode ?? 'incremental'
    if (!SYNC_MODES.has(mode)) throw Error('Use --mode incremental|full|reconcile')
    return client.send(`data-sources/connections/${id}/sync`, {
      knowledge_base_id: kb,
      mode,
      ...(options['idempotency-key'] ? { idempotency_key: options['idempotency-key'] } : {})
    })
  }

  if (sub === 'job') {
    const [jobId] = args
    requireUuid(jobId, 'sync_job_id')
    return client.get(`data-sources/sync-jobs/${jobId}`)
  }

  if (sub === 'browse') {
    const [id] = args
    requireUuid(id, 'connection_id')
    const params = new URLSearchParams()
    if (options.prefix !== undefined) params.set('prefix', options.prefix)
    if (options.cursor) params.set('cursor', options.cursor)
    if (options.limit) params.set('limit', String(options.limit))
    const qs = params.toString()
    return client.get(`data-sources/connections/${id}/browse${qs ? `?${qs}` : ''}`)
  }

  if (sub === 'resources') {
    const [id] = args
    requireUuid(id, 'connection_id')
    const params = new URLSearchParams()
    if (options.mode) {
      if (!['remote', 'synced'].includes(options.mode)) throw Error('Use --mode remote|synced')
      params.set('mode', options.mode)
    }
    if (options.space) params.set('spaceId', options.space)
    if (options.parent) params.set('parentExternalId', options.parent)
    if (options.cursor) params.set('cursor', options.cursor)
    if (options.limit) params.set('limit', String(options.limit))
    const qs = params.toString()
    return client.get(`data-sources/connections/${id}/resources${qs ? `?${qs}` : ''}`)
  }

  if (sub === 'edge-token') {
    const [action, connId, tokenId] = args
    if (action === 'list') {
      requireUuid(connId, 'connection_id')
      return client.get(`data-sources/connections/${connId}/edge-tokens`)
    }
    if (action === 'create') {
      requireUuid(connId, 'connection_id')
      if (!options.name) throw Error('Use dw source edge-token create <connection-uuid> --name <label> [--expires-days 90]')
      const expiresDays = options['expires-days'] !== undefined ? Number(options['expires-days']) : 90
      if (!Number.isInteger(expiresDays) || expiresDays < 1 || expiresDays > 3650) {
        throw Error('--expires-days must be an integer between 1 and 3650')
      }
      return client.send(`data-sources/connections/${connId}/edge-tokens`, {
        name: options.name,
        expires_in_days: expiresDays
      })
    }
    if (action === 'revoke') {
      requireUuid(connId, 'connection_id')
      requireUuid(tokenId, 'token_id')
      return client.del(`data-sources/connections/${connId}/edge-tokens/${tokenId}`)
    }
    throw Error('Use dw source edge-token list|create|revoke <connection-uuid> [token-uuid]')
  }

  throw Error('Use dw source catalog|list|get|create|update|verify|delete|sync|job|edge-token')
}
