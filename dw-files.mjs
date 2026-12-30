import { createHash, randomUUID } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { kbPath, uuid } from './dw-ingest.mjs'
import { directoryPath } from './dw-manifest.mjs'
import { collectSearchPages } from './dw-search.mjs'
import { handleDuplicateResolveCommand, handleDuplicatesCommand } from './dw-catalog.mjs'

function requireUuid(value, label) {
  if (!value || !uuid.test(value)) throw Error(`A valid ${label} UUID is required`)
  return value
}

function parseFieldPairs(entries = []) {
  if (!entries.length) return undefined
  const out = {}
  for (const raw of entries) {
    const idx = raw.indexOf('=')
    if (idx < 1) throw Error('Use --field key=value')
    const key = raw.slice(0, idx).trim()
    const val = raw.slice(idx + 1)
    if (!key) throw Error('Use --field key=value')
    out[key] = val.startsWith('[') || val.startsWith('{') ? JSON.parse(val) : val
  }
  return out
}

function parseTags(entries = []) {
  if (!entries.length) return undefined
  return entries.map((t) => t.replace('=', ':'))
}

function parseRange(raw, label) {
  const match = /^(\d+)(?:-(\d+))?$/.exec(String(raw).trim())
  if (!match) throw Error(`Use --${label} <start> or <start>-<end>`)
  const start = Number(match[1])
  const end = match[2] !== undefined ? Number(match[2]) : start
  return [start, end]
}

function parseExpectedCurrent(value) {
  if (value === undefined) return undefined
  if (value === 'none' || value === 'null') return null
  return requireUuid(value, '--expected-current')
}

async function openRegularFile(filePath) {
  const full = resolve(filePath)
  const info = await lstat(full)
  if (!info.isFile()) throw Error(`Expected a regular file: ${filePath}`)
  const real = await realpath(full)
  return { full: real, name: basename(real), size: info.size, blob: await openAsBlob(real) }
}

export const DEFAULT_WAIT_TIMEOUT_MS = 600_000

export function resolveWaitTimeoutMs(options = {}, env = process.env) {
  const raw = options['wait-timeout'] ?? env.DATAWORK_WAIT_TIMEOUT_SECONDS
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_WAIT_TIMEOUT_MS
  const seconds = Number(String(raw).trim())
  if (!Number.isInteger(seconds) || seconds < 10 || seconds > 3600) {
    throw Error('--wait-timeout (or DATAWORK_WAIT_TIMEOUT_SECONDS) must be an integer number of seconds between 10 and 3600')
  }
  return seconds * 1000
}

export async function waitForJob(client, jobId, { intervalMs = 2000, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, via = 'mcp' } = {}) {
  requireUuid(jobId, 'job_id')
  const deadline = Date.now() + timeoutMs
  while (true) {
    const job = via === 'rest'
      ? await client.get(`jobs/${jobId}`)
      : await client.tool('get_job', { job_id: jobId })
    if (!['queued', 'running'].includes(job.status)) return job
    if (Date.now() >= deadline) {
      throw Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for job ${jobId} (status=${job.status}); retry with --wait-timeout <seconds>`)
    }
    await sleep(intervalMs)
  }
}

const KB_CREATE_TYPES = new Set(['custom', 'data'])
const KB_STORAGE_POLICIES = new Set(['managed', 'external_synced', 'external_reference'])
const KB_DOWNLOAD_POLICIES = new Set(['allow_all', 'evidence_pages_only', 'deny_members'])

function parseTriBool(raw, label) {
  if (raw === undefined) return undefined
  const v = String(raw).trim().toLowerCase()
  if (v === 'true' || v === '1' || v === 'on') return true
  if (v === 'false' || v === '0' || v === 'off') return false
  if (v === 'inherit' || v === 'null' || v === 'default') return null
  throw Error(`--${label} must be true, false, or inherit`)
}

function parseBoolOption(raw, label) {
  if (raw === undefined) return undefined
  const v = String(raw).trim().toLowerCase()
  if (v === 'true' || v === '1' || v === 'on') return true
  if (v === 'false' || v === '0' || v === 'off') return false
  throw Error(`--${label} must be true or false`)
}

export async function handleKbCommand(client, sub, args, options) {
  if (sub === 'list') {
    let cursor
    const items = []
    let firstPage
    do {
      const page = await client.tool('list_knowledge_bases', {
        limit: 100,
        cursor,
        ...(options.type ? { type: options.type } : {}),
        ...(options['include-fields'] ? { include_document_fields: true } : {})
      })
      firstPage ??= page
      items.push(...(page.items ?? []))
      cursor = page.next_cursor
    } while (cursor)
    return {
      items,
      ...(firstPage?.organization_vocabularies ? { organization_vocabularies: firstPage.organization_vocabularies } : {}),
      ...(firstPage?.root_paths ? { root_paths: firstPage.root_paths } : {}),
      ...(firstPage?.filter_operators ? { filter_operators: firstPage.filter_operators } : {})
    }
  }
  if (sub === 'get') {
    const [kbId] = args
    requireUuid(kbId, 'knowledge_base_id')
    return client.get(`knowledge-bases/${kbId}`)
  }
  if (sub === 'create') {
    const [name] = args
    if (!name || !options.org) {
      throw Error('Use dw kb create <name> --org <organization-id> [--type custom|data] [--storage-policy managed|external_synced|external_reference] [--description <text>] [--watch]')
    }
    if (options.type && !KB_CREATE_TYPES.has(options.type)) {
      throw Error('Use --type custom|data')
    }
    const storagePolicy = options['storage-policy']
    if (storagePolicy && !KB_STORAGE_POLICIES.has(storagePolicy)) {
      throw Error('Use --storage-policy managed|external_synced|external_reference')
    }
    if (options.type === 'data' && storagePolicy === 'external_reference') {
      throw Error('Data knowledge bases (--type data) cannot use --storage-policy external_reference')
    }
    const via = options.via ?? 'mcp'
    if (!['mcp', 'rest'].includes(via)) throw Error('Use --via mcp or --via rest')
    const payload = {
      organization_id: options.org,
      name,
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options.type ? { type: options.type } : {}),
      ...(storagePolicy ? { storage_policy: storagePolicy } : {})
    }
    const created = via === 'rest'
      ? await client.send('knowledge-bases', payload)
      : await client.tool('create_knowledge_base', payload)
    if (!options.watch || !created.job_id) return created
    const job = await waitForJob(client, created.job_id, { via, timeoutMs: resolveWaitTimeoutMs(options) })
    return { ...created, job }
  }
  if (sub === 'update') {
    const [kbId] = args
    requireUuid(kbId, 'knowledge_base_id')
    if (options['download-policy'] && !KB_DOWNLOAD_POLICIES.has(options['download-policy'])) {
      throw Error('Use --download-policy allow_all|evidence_pages_only|deny_members')
    }
    const payload = {
      ...(options.name !== undefined ? { name: options.name } : {}),
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options['download-policy'] ? { download_policy: options['download-policy'] } : {})
    }
    if (!Object.keys(payload).length) {
      throw Error('Provide at least one field to update (--name, --description, or --download-policy)')
    }
    return client.patch(`knowledge-bases/${kbId}`, payload)
  }
  if (sub === 'delete') {
    const [kbId] = args
    requireUuid(kbId, 'knowledge_base_id')
    if (!options.confirm) throw Error('dw kb delete requires --confirm')
    return client.del(`knowledge-bases/${kbId}`)
  }
  if (sub === 'settings') {
    const [action, kbId] = args
    requireUuid(kbId, 'knowledge_base_id')
    if (action === 'get') {
      return client.get(`knowledge-bases/${kbId}/settings`)
    }
    if (action === 'set') {
      const ingestion = {
        ...(parseTriBool(options['vlm-recognition'], 'vlm-recognition') !== undefined ? { vlmImageRecognitionEnabled: parseTriBool(options['vlm-recognition'], 'vlm-recognition') } : {}),
        ...(parseTriBool(options['vlm-annotation'], 'vlm-annotation') !== undefined ? { vlmImageAnnotationEnabled: parseTriBool(options['vlm-annotation'], 'vlm-annotation') } : {}),
        ...(parseTriBool(options['auto-annotation'], 'auto-annotation') !== undefined ? { autoAnnotationEnabled: parseTriBool(options['auto-annotation'], 'auto-annotation') } : {}),
        ...(parseTriBool(options['notes-extraction'], 'notes-extraction') !== undefined ? { notesExtractionEnabled: parseTriBool(options['notes-extraction'], 'notes-extraction') } : {}),
        ...(parseTriBool(options['structured-extraction'], 'structured-extraction') !== undefined ? { structuredExtractionEnabled: parseTriBool(options['structured-extraction'], 'structured-extraction') } : {})
      }
      const version = {
        ...(parseBoolOption(options['auto-publish'], 'auto-publish') !== undefined ? { autoPublish: parseBoolOption(options['auto-publish'], 'auto-publish') } : {}),
        ...(parseBoolOption(options['wait-for-annotation'], 'wait-for-annotation') !== undefined ? { waitForAnnotationBeforePublish: parseBoolOption(options['wait-for-annotation'], 'wait-for-annotation') } : {})
      }
      const payload = {
        ...(Object.keys(ingestion).length ? { ingestion } : {}),
        ...(Object.keys(version).length ? { version } : {})
      }
      if (!Object.keys(payload).length) {
        throw Error('Provide at least one setting flag (--auto-publish, --wait-for-annotation, --vlm-recognition, --vlm-annotation, --auto-annotation, --notes-extraction, --structured-extraction)')
      }
      return client.patch(`knowledge-bases/${kbId}/settings`, payload)
    }
    throw Error('Use dw kb settings get|set <kb-uuid> [...]')
  }
  throw Error('Use dw kb list|get|create|update|delete|settings')
}

export async function handleJobCommand(client, sub, args, options) {
  const [jobId] = args
  requireUuid(jobId, 'job_id')
  if (sub === 'status') {
    return options.watch
      ? waitForJob(client, jobId, { timeoutMs: resolveWaitTimeoutMs(options) })
      : client.tool('get_job', { job_id: jobId })
  }
  if (sub === 'retry') return client.tool('retry_job', { job_id: jobId })
  if (sub === 'cancel') return client.tool('cancel_job', { job_id: jobId })
  throw Error('Use dw job status|retry|cancel <job-id>')
}

export async function handleRemoteBatch(client, kb, batchId, options) {
  requireUuid(kb, 'knowledge_base_id')
  requireUuid(batchId, 'batch_id')
  const timeoutMs = resolveWaitTimeoutMs(options)
  const deadline = Date.now() + timeoutMs
  while (true) {
    const result = await client.tool('get_ingestion_batch', { knowledge_base_id: kb, batch_id: batchId })
    const items = result.batch?.items ?? []
    const active = items.some((item) => ['queued', 'running'].includes(item.status))
    if (!options.watch || !active) return result
    if (Date.now() >= deadline) {
      throw Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for batch ${batchId}; retry with --wait-timeout <seconds>`)
    }
    await sleep(2000)
  }
}

export async function stageFile(client, kb, filePath, options = {}) {
  const base = kbPath(kb)
  const file = await openRegularFile(filePath)
  const form = new FormData()
  form.set('file', file.blob, file.name)
  if (options['target-document']) {
    form.set('target_document_id', requireUuid(options['target-document'], '--target-document'))
    form.set('confirm_new_version', 'true')
  } else if (options['confirm-new-version']) {
    form.set('confirm_new_version', 'true')
  }
  const staged = await client.send(base + '/uploads', form)
  return { file_name: file.name, size_bytes: file.size, ...staged }
}

function uploadMetaOptions(options) {
  const tags = parseTags(options.tag)
  const profile_overrides = parseFieldPairs(options.field)
  return {
    ...(options.path ? { hierarchy_path: directoryPath(options.path) } : {}),
    ...(tags ? { tags } : {}),
    ...(options.description !== undefined ? { description: options.description } : {}),
    ...(profile_overrides ? { profile_overrides } : {}),
    ...(options['l0-mode'] ? { l0_mode: options['l0-mode'] } : {}),
    ...(options.pipeline ? { pipeline_id: options.pipeline } : {}),
    ...(options['doc-type'] ? { document_type: options['doc-type'] } : {})
  }
}

export async function handleFileCommand(client, sub, args, options) {
  const kb = requireUuid(options.kb, '--kb')
  if (sub === 'stage') {
    if (args.length !== 1) throw Error('Use dw file stage <path> --kb <uuid>')
    return stageFile(client, kb, args[0])
  }
  if (sub !== 'upload') throw Error('Use dw file stage|upload <path...> --kb <uuid>')
  if (!args.length) throw Error('Provide one or more file paths to upload')
  const via = options.via ?? 'mcp'
  if (!['mcp', 'direct'].includes(via)) throw Error('Use --via mcp or --via direct')
  if (options.publish && (!options.confirm || !options.reason?.trim())) {
    throw Error('--publish requires --confirm --reason <text>')
  }

  const meta = uploadMetaOptions(options)
  if (via === 'direct') {
    if (args.length !== 1) throw Error('--via direct supports one file at a time; use --via mcp for batches')
    const file = await openRegularFile(args[0])
    const form = new FormData()
    form.set('file', file.blob, file.name)
    form.set('source_system', 'cli')
    if (meta.hierarchy_path) form.set('hierarchy_path', meta.hierarchy_path)
    if (meta.pipeline_id) form.set('pipeline_id', meta.pipeline_id)
    if (meta.document_type) form.set('document_type', meta.document_type)
    if (meta.description !== undefined) form.set('description', meta.description)
    if (meta.tags) form.set('tags', JSON.stringify(meta.tags))
    if (meta.profile_overrides) form.set('profile_overrides', JSON.stringify(meta.profile_overrides))
    if (meta.l0_mode) form.set('l0_mode', meta.l0_mode)
    if (options['target-document']) {
      form.set('target_document_id', requireUuid(options['target-document'], '--target-document'))
      form.set('confirm_new_version', 'true')
    } else if (options['confirm-new-version']) {
      form.set('confirm_new_version', 'true')
    }
    const headers = options['idempotency-key'] ? { 'Idempotency-Key': options['idempotency-key'] } : {}
    const uploaded = await client.send(kbPath(kb) + '/documents', form, { headers })
    return finalizeUpload(client, kb, uploaded, options)
  }

  // via === 'mcp': stage to upload_ref then call upload_document or upload_documents_batch
  if (args.length === 1) {
    const staged = await stageFile(client, kb, args[0], options)
    const idempotency_key = options['idempotency-key'] ?? `dw-file-${randomUUID()}`
    const versionTarget = options['target-document']
      ? {
          target_document_id: requireUuid(options['target-document'], '--target-document'),
          confirm_new_version: true
        }
      : options['confirm-new-version']
        ? { confirm_new_version: true }
        : {}
    const uploaded = await client.tool('upload_document', {
      knowledge_base_id: kb,
      upload_ref: staged.upload_ref,
      idempotency_key,
      ...versionTarget,
      ...meta
    })
    return finalizeUpload(client, kb, { staged, ...uploaded }, options)
  }

  if (options['target-document'] || options['confirm-new-version']) {
    throw Error('--target-document and --confirm-new-version are only supported for single-file uploads')
  }

  if (args.length > 10) throw Error('MCP batch upload supports 1..10 files; use dw ingest <dir> for larger sets')
  const items = []
  for (let i = 0; i < args.length; i += 1) {
    const staged = await stageFile(client, kb, args[i])
    items.push({
      upload_ref: staged.upload_ref,
      idempotency_key: options['idempotency-key'] ? `${options['idempotency-key']}-${i}` : `dw-batch-${randomUUID()}`,
      ...meta
    })
  }
  const accepted = await client.tool('upload_documents_batch', { knowledge_base_id: kb, items })
  if (!options.wait && !options.publish) return accepted
  const waited = await handleRemoteBatch(client, kb, accepted.batch_id, { ...options, watch: true })
  const published = []
  if (options.publish) {
    for (const item of waited.batch?.items ?? []) {
      const isReady = item.version_status === 'ready' || item.pipeline_stages?.publication === 'ready'
      if (item.document_id && item.version_id && isReady) {
        const doc = await client.tool('get_document', { knowledge_base_id: kb, document_id: item.document_id })
        published.push(
          await client.tool('publish_document_version', {
            knowledge_base_id: kb,
            document_id: item.document_id,
            version_id: item.version_id,
            confirm: true,
            reason: options.reason,
            expected_current_version_id: doc.current_version_id ?? null
          })
        )
      }
    }
  }
  return { ...accepted, batch: waited.batch, ...(options.publish ? { published } : {}) }
}

async function finalizeUpload(client, kb, uploaded, options) {
  if (!options.wait && !options.publish) return uploaded
  const job = uploaded.job_id ? await waitForJob(client, uploaded.job_id, { timeoutMs: resolveWaitTimeoutMs(options) }) : null
  if (!options.publish) return { ...uploaded, job }
  const isReady =
    job?.version_status === 'ready' ||
    job?.pipeline_stages?.publication === 'ready' ||
    uploaded.version_status === 'ready'
  if (job && !isReady) {
    throw Error(
      `Upload job finished with status=${job.status}, version_status=${job.version_status ?? job.pipeline_stages?.publication ?? 'unknown'}; cannot publish`
    )
  }
  const doc = await client.tool('get_document', { knowledge_base_id: kb, document_id: uploaded.document_id })
  const published = await client.tool('publish_document_version', {
    knowledge_base_id: kb,
    document_id: uploaded.document_id,
    version_id: uploaded.version_id,
    confirm: true,
    reason: options.reason,
    expected_current_version_id: doc.current_version_id ?? null
  })
  return { ...uploaded, job, published }
}

export async function handleDocCommand(client, sub, args, options) {
  if (sub === 'bulk-metadata') {
    return handleBulkMetadataCommand(client, options)
  }
  if (sub === 'duplicates') {
    return handleDuplicatesCommand(client, args[0], options)
  }
  if (sub === 'duplicate-resolve') {
    return handleDuplicateResolveCommand(client, args[0], args[1], options)
  }
  const [kb, docId, verArg] = args
  requireUuid(kb, 'knowledge_base_id')
  requireUuid(docId, 'document_id')
  const base = { knowledge_base_id: kb, document_id: docId }

  if (sub === 'get') return client.tool('get_document', base)
  if (sub === 'versions') return client.tool('get_document_versions', base)
  if (sub === 'outline') {
    return client.tool('get_document_outline', {
      ...base,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {})
    })
  }
  if (sub === 'read') {
    const version_id = requireUuid(verArg ?? options.version, 'version_id')
    const selectors = []
    if (options.section) selectors.push(['section_id', options.section])
    if (options.pages) selectors.push(['page_range', parseRange(options.pages, 'pages')])
    if (options.slides) selectors.push(['slide_range', parseRange(options.slides, 'slides')])
    if (options.sheet) selectors.push(['sheet_name', options.sheet])
    if (options.chunks) selectors.push(['chunk_range', parseRange(options.chunks, 'chunks')])
    if (options.timecode) selectors.push(['timecode_range', parseRange(options.timecode, 'timecode')])
    if (selectors.length !== 1) {
      throw Error('Specify exactly one selector: --section, --pages, --slides, --sheet, --chunks, or --timecode')
    }
    const [key, value] = selectors[0]
    return client.tool('read_document_chunks', {
      ...base,
      version_id,
      selector: { [key]: value },
      ...(options['max-chars'] ? { max_chars: Number(options['max-chars']) } : {})
    })
  }
  if (sub === 'relations') {
    return client.tool('get_file_relations', {
      ...base,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {}),
      ...(options['relation-type']?.length ? { relation_types: options['relation-type'] } : {}),
      ...(options.limit ? { limit: Number(options.limit) } : {})
    })
  }
  if (sub === 'link') {
    const target_document_id = requireUuid(verArg, 'target_document_id')
    return client.tool('link_file_relation', {
      ...base,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {}),
      target_document_id,
      ...(options['target-version'] ? { target_version_id: requireUuid(options['target-version'], '--target-version') } : {}),
      ...(options.kind ? { kind: options.kind } : {}),
      ...(options.note !== undefined ? { note: options.note } : {})
    })
  }
  if (sub === 'unlink') {
    const relation_id = requireUuid(verArg, 'relation_id')
    return client.tool('unlink_file_relation', {
      ...base,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {}),
      relation_id
    })
  }
  if (sub === 'metadata') {
    const payload = {
      ...base,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {}),
      ...(options.path ? { hierarchy_path: directoryPath(options.path) } : {}),
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(parseTags(options.tag) ? { tags: parseTags(options.tag) } : {}),
      ...(parseFieldPairs(options.field) ? { profile_overrides: parseFieldPairs(options.field) } : {}),
      ...(options['trigger-llm-l0'] ? { trigger_llm_l0: true } : {})
    }
    return client.tool('update_document_metadata', payload)
  }
  if (sub === 'publish' || sub === 'rollback') {
    const version_id = requireUuid(verArg ?? options.version, 'version_id')
    if (!options.confirm || !options.reason?.trim()) {
      throw Error(`dw doc ${sub} requires --confirm --reason <text>`)
    }
    const expected = parseExpectedCurrent(options['expected-current'])
    return client.tool(sub === 'publish' ? 'publish_document_version' : 'rollback_document_version', {
      ...base,
      version_id,
      confirm: true,
      reason: options.reason,
      ...(expected !== undefined ? { expected_current_version_id: expected } : {})
    })
  }
  if (sub === 'reprocess') {
    const version_id = requireUuid(verArg ?? options.version, 'version_id')
    if (!options.confirm || !options.reason?.trim()) {
      throw Error('dw doc reprocess requires --confirm --reason <text>')
    }
    const reprocessed = await client.tool('reprocess_document', {
      ...base,
      version_id,
      confirm: true,
      reason: options.reason,
      idempotency_key: options['idempotency-key'] ?? `dw-reprocess-${randomUUID()}`
    })
    if (!options.watch || !reprocessed.job_id) return reprocessed
    const job = await waitForJob(client, reprocessed.job_id, { timeoutMs: resolveWaitTimeoutMs(options) })
    return { ...reprocessed, job }
  }
  if (sub === 'archive' || sub === 'delete') {
    if (!options.confirm || !options.reason?.trim()) {
      throw Error(`dw doc ${sub} requires --confirm --reason <text>`)
    }
    const version_id = (verArg ?? options.version)
      ? requireUuid(verArg ?? options.version, 'version_id')
      : undefined
    const expected = parseExpectedCurrent(options['expected-current'])
    return client.tool('delete_document', {
      ...base,
      ...(version_id ? { version_id } : {}),
      mode: sub,
      confirm: true,
      reason: options.reason,
      ...(expected !== undefined ? { expected_current_version_id: expected } : {}),
      ...(options['confirm-historical'] ? { confirm_historical_impact: true } : {}),
      ...(options['operation-id'] ? { operation_id: requireUuid(options['operation-id'], '--operation-id') } : {})
    })
  }
  throw Error('Use dw doc get|versions|outline|read|relations|link|unlink|duplicates|duplicate-resolve|metadata|bulk-metadata|publish|rollback|reprocess|archive|delete')
}

function normalizeTagPair(raw, flagName) {
  const idx = String(raw).indexOf('=')
  const colonIdx = String(raw).indexOf(':')
  const split = idx > 0 ? idx : colonIdx
  if (split <= 0 || split === String(raw).length - 1) {
    throw Error(`Invalid ${flagName} "${raw}"; expected key=value`)
  }
  return `${String(raw).slice(0, split).trim()}:${String(raw).slice(split + 1).trim()}`
}

function rewritePathPrefix(currentPath, fromPath, toPath) {
  const cur = directoryPath(currentPath || '/')
  const dst = directoryPath(toPath)
  if (!fromPath) return dst
  const src = directoryPath(fromPath)
  if (cur === src) return dst
  if (src === '/') return dst === '/' ? cur : `${dst}${cur}`
  if (cur.startsWith(`${src}/`)) {
    const suffix = cur.slice(src.length)
    return dst === '/' ? suffix : `${dst}${suffix}`
  }
  return cur
}

function sameStringArray(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

async function runBounded(items, concurrency, worker) {
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++
        await worker(items[index], index)
      }
    })
  )
}

export async function handleBulkMetadataCommand(client, options) {
  const kb = requireUuid(options.kb, '--kb')
  const dryRun = Boolean(options['dry-run'])
  const confirm = Boolean(options.confirm)
  if (!dryRun && !confirm) {
    throw Error('dw doc bulk-metadata requires --dry-run (preview impact report) or --confirm (execute changes)')
  }
  const concurrency = options.concurrency ? Number(options.concurrency) : 4
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw Error('--concurrency must be an integer between 1 and 8')
  }

  const fromPath = options['from-path'] ? directoryPath(options['from-path']) : undefined
  const toPath = options['to-path'] ? directoryPath(options['to-path']) : undefined
  const matchTags = options['match-tag']?.map((t) => normalizeTagPair(t, '--match-tag'))
  const addTags = options['add-tag']?.map((t) => normalizeTagPair(t, '--add-tag')) ?? []
  const removeTags = new Set((options['remove-tag'] ?? []).map((t) => normalizeTagPair(t, '--remove-tag')))
  const replaceTags = (options['replace-tag'] ?? []).map((entry) => {
    const parts = String(entry).split('=>')
    if (parts.length !== 2) throw Error(`Invalid --replace-tag "${entry}"; expected old_k=old_v=>new_k=new_v`)
    return {
      from: normalizeTagPair(parts[0], '--replace-tag'),
      to: normalizeTagPair(parts[1], '--replace-tag')
    }
  })
  const fieldOverrides = parseFieldPairs(options.field)
  const hasMutationFlags = Boolean(
    toPath !== undefined ||
      addTags.length ||
      removeTags.size ||
      replaceTags.length ||
      fieldOverrides ||
      options.description !== undefined
  )

  // Rollback mode: --rollback-file provided without mutation flags
  if (options['rollback-file'] && !hasMutationFlags) {
    const manifest = JSON.parse(await readFile(resolve(options['rollback-file']), 'utf8'))
    if (manifest?.schema !== 'dw-bulk-metadata-rollback-v1' || !Array.isArray(manifest.items)) {
      throw Error('Invalid bulk-metadata rollback manifest')
    }
    if (manifest.knowledge_base_id !== kb) {
      throw Error(`Rollback manifest targets knowledge base ${manifest.knowledge_base_id}, not ${kb}`)
    }
    const items = manifest.items
    if (dryRun) {
      return {
        mode: 'rollback_dry_run',
        knowledge_base_id: kb,
        matched_count: items.length,
        changed_count: items.length,
        items
      }
    }
    const succeeded = []
    const failed = []
    await runBounded(items, concurrency, async (item) => {
      try {
        const payload = {
          knowledge_base_id: kb,
          document_id: item.document_id,
          ...(item.version_id ? { version_id: item.version_id } : {}),
          ...(item.before?.hierarchy_path !== undefined ? { hierarchy_path: item.before.hierarchy_path } : {}),
          ...(Array.isArray(item.before?.tags) ? { tags: item.before.tags } : {}),
          ...(item.before?.description !== undefined ? { description: item.before.description } : {})
        }
        await client.tool('update_document_metadata', payload)
        succeeded.push({ document_id: item.document_id, file_name: item.file_name, restored: item.before })
      } catch (error) {
        failed.push({ document_id: item.document_id, file_name: item.file_name, error: error.message })
      }
    })
    return {
      mode: 'rollback',
      knowledge_base_id: kb,
      matched_count: items.length,
      succeeded_count: succeeded.length,
      failed_count: failed.length,
      succeeded,
      failed
    }
  }

  if (!hasMutationFlags) {
    throw Error('Provide at least one mutation (--to-path, --add-tag, --remove-tag, --replace-tag, --field, --description) or --rollback-file')
  }

  const searchResult = await collectSearchPages(
    (args) => client.tool('retrieve_files', args),
    {
      knowledge_base_ids: [kb],
      ...(fromPath ? { path_prefix: fromPath } : {}),
      ...(matchTags?.length ? { tags: { all: matchTags } } : {}),
      ...(options.query ? { query: options.query } : {})
    },
    { all: true }
  )

  const files = searchResult.files ?? []
  const changes = []
  let unchangedCount = 0

  for (const file of files) {
    const beforePath = directoryPath(file.hierarchy_path || '/')
    const beforeTags = [...new Set((file.tags ?? []).map((t) => String(t).trim()).filter(Boolean))].sort()

    const afterPath = toPath !== undefined ? rewritePathPrefix(beforePath, fromPath, toPath) : beforePath
    let nextTags = beforeTags.filter((t) => !removeTags.has(t))
    if (replaceTags.length) {
      nextTags = nextTags.map((t) => {
        const hit = replaceTags.find((rule) => rule.from === t)
        return hit ? hit.to : t
      })
    }
    for (const tag of addTags) nextTags.push(tag)
    const afterTags = [...new Set(nextTags)].sort()

    const pathChanged = toPath !== undefined && afterPath !== beforePath
    const tagsChanged =
      (addTags.length > 0 || removeTags.size > 0 || replaceTags.length > 0) &&
      !sameStringArray(beforeTags, afterTags)
    const fieldsChanged = Boolean(fieldOverrides)
    const descChanged = options.description !== undefined

    if (!pathChanged && !tagsChanged && !fieldsChanged && !descChanged) {
      unchangedCount += 1
      continue
    }

    const before = {
      ...(pathChanged ? { hierarchy_path: beforePath } : {}),
      ...(tagsChanged ? { tags: beforeTags } : {}),
      ...(descChanged && typeof file.summary === 'string' ? { description: file.summary } : {})
    }
    const after = {
      ...(pathChanged ? { hierarchy_path: afterPath } : {}),
      ...(tagsChanged ? { tags: afterTags } : {}),
      ...(fieldsChanged ? { profile_overrides: fieldOverrides } : {}),
      ...(descChanged ? { description: options.description } : {})
    }
    changes.push({
      document_id: file.document_id,
      version_id: file.version_id,
      file_name: file.file_name,
      before,
      after
    })
  }

  if (dryRun) {
    return {
      mode: 'dry_run',
      knowledge_base_id: kb,
      matched_count: files.length,
      changed_count: changes.length,
      unchanged_count: unchangedCount,
      changes
    }
  }

  let rollbackPath = null
  if (options['rollback-file']) {
    rollbackPath = resolve(options['rollback-file'])
    await mkdir(dirname(rollbackPath), { recursive: true })
    await writeFile(
      rollbackPath,
      JSON.stringify(
        {
          schema: 'dw-bulk-metadata-rollback-v1',
          knowledge_base_id: kb,
          created_at: new Date().toISOString(),
          items: changes.map(({ document_id, version_id, file_name, before }) => ({
            document_id,
            version_id,
            file_name,
            before
          }))
        },
        null,
        2
      ) + '\n',
      { mode: 0o600 }
    )
  }

  const succeeded = []
  const failed = []
  await runBounded(changes, concurrency, async (change) => {
    try {
      await client.tool('update_document_metadata', {
        knowledge_base_id: kb,
        document_id: change.document_id,
        version_id: change.version_id,
        ...change.after
      })
      succeeded.push({ document_id: change.document_id, version_id: change.version_id, file_name: change.file_name, after: change.after })
    } catch (error) {
      failed.push({ document_id: change.document_id, version_id: change.version_id, file_name: change.file_name, error: error.message })
    }
  })

  return {
    mode: 'apply',
    knowledge_base_id: kb,
    matched_count: files.length,
    changed_count: changes.length,
    unchanged_count: unchangedCount,
    succeeded_count: succeeded.length,
    failed_count: failed.length,
    ...(rollbackPath ? { rollback_file: rollbackPath } : {}),
    succeeded,
    failed
  }
}

export async function handleSetCommand(client, sub, args, options) {
  if (sub === 'list') {
    const query = options.limit ? `?limit=${encodeURIComponent(String(options.limit))}` : ''
    return client.send(`document-sets${query}`, undefined, { method: 'GET' })
  }
  if (sub === 'create') {
    const [name] = args
    const versionIds = options['version-id'] ?? []
    if (!name || !versionIds.length) {
      throw Error('Use dw set create <name> --version-id <uuid> [--version-id <uuid>...] [--description <text>]')
    }
    for (const id of versionIds) requireUuid(id, '--version-id')
    return client.send('document-sets', {
      name,
      ...(options.description !== undefined ? { description: options.description } : {}),
      version_ids: versionIds
    })
  }
  if (sub === 'get') {
    const [setId] = args
    requireUuid(setId, 'document_set_id')
    return client.send(`document-sets/${setId}`, undefined, { method: 'GET' })
  }
  if (sub === 'delete') {
    const [setId] = args
    requireUuid(setId, 'document_set_id')
    if (!options.confirm) throw Error('dw set delete requires --confirm')
    return client.send(`document-sets/${setId}`, undefined, { method: 'DELETE' })
  }
  throw Error('Use dw set list|create|get|delete')
}

export async function handleDataCommand(client, sub, _args, options) {
  if (sub === 'tables') {
    return client.tool('list_data_tables', {
      ...(options.kb ? { knowledge_base_ids: [requireUuid(options.kb, '--kb')] } : {}),
      ...(options.limit ? { limit: Number(options.limit) } : {})
    })
  }
  if (sub === 'query') {
    const kb = requireUuid(options.kb, '--kb')
    const tables = (options.table ?? []).map((raw) => {
      const [aliasPart, rest] = raw.split('=')
      if (!aliasPart || !rest) throw Error('Use --table alias=<version-uuid>[:sheet]')
      const [verId, sheetName] = rest.split(':')
      return {
        alias: aliasPart.trim(),
        version_id: requireUuid(verId, '--table version_id'),
        ...(sheetName ? { sheet: sheetName.trim() } : {})
      }
    })
    const versionId = options.version ? requireUuid(options.version, '--version') : undefined
    if (!versionId && !tables.length) {
      throw Error('Use --version <version-uuid> or --table alias=<version-uuid>')
    }
    const mode = options.sql ? 'sql' : (options.mode ?? 'aggregate')
    const filter = options.filter?.length
      ? (options.filter.length === 1 && options.filter[0].trim().startsWith('{')
          ? JSON.parse(options.filter[0])
          : {
              logic: 'and',
              conditions: options.filter.map((raw) => {
                if (raw.trim().startsWith('{')) return JSON.parse(raw)
                const [key, operator, ...valParts] = raw.split(':')
                const valRaw = valParts.join(':')
                const value = valRaw.startsWith('[') ? JSON.parse(valRaw) : (/^-?\d+(?:\.\d+)?$/.test(valRaw) ? Number(valRaw) : valRaw)
                return { key, operator, value }
              })
            })
      : undefined
    return client.tool('query_data_table', {
      knowledge_base_id: kb,
      ...(tables.length ? { tables } : { version_id: versionId, ...(options.sheet ? { sheet: options.sheet } : {}) }),
      mode,
      ...(options.sql ? { sql: options.sql } : {}),
      ...(options.operation ? { operation: options.operation } : {}),
      ...(options.aggregation ? { aggregation: options.aggregation } : {}),
      ...(options['group-by'] ? { group_by_key: options['group-by'] } : {}),
      ...(options['value-key'] ? { value_key: options['value-key'] } : {}),
      ...(options['compare-value-key'] ? { compare_value_key: options['compare-value-key'] } : {}),
      ...(options['target-label'] ? { target_label: options['target-label'] } : {}),
      ...(options['time-bucket'] ? { time_bucket: options['time-bucket'] } : {}),
      ...(filter ? { filter } : {}),
      ...(options['max-groups'] ? { max_groups: Number(options['max-groups']) } : {}),
      ...(options['fold-others'] ? { fold_others: true } : {}),
      ...(options['max-rows'] ? { max_rows: Number(options['max-rows']) } : {}),
      ...(options['min-group-size'] ? { minimum_group_size: Number(options['min-group-size']) } : {})
    })
  }
  throw Error('Use dw data tables|query')
}

export async function handleEvidenceCommand(client, query, options) {
  const versions = options.version ? [options.version] : []
  const versionIds = [...(options['version-id'] ?? []), ...versions]
  if (!query || !versionIds.length) {
    throw Error('Use dw evidence "<query>" --version-id <uuid> [--version-id <uuid>...]')
  }
  for (const id of versionIds) requireUuid(id, '--version-id')
  return client.tool('retrieve_files_evidence', { query, version_ids: versionIds })
}

export async function downloadViaMcp(client, kb, docId, versionId, output) {
  requireUuid(kb, 'knowledge_base_id')
  requireUuid(docId, 'document_id')
  requireUuid(versionId, 'version_id')
  const raw = await client.toolRaw('get_document_source', {
    knowledge_base_id: kb,
    document_id: docId,
    version_id: versionId
  })
  const resource = raw.content?.find((item) => item.type === 'resource')?.resource
  if (!resource?.blob) throw Error('get_document_source returned no resource blob')
  const bytes = Buffer.from(resource.blob, 'base64')
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (raw.structuredContent.source_hash && actual !== raw.structuredContent.source_hash) {
    throw Error('MCP source SHA-256 check failed')
  }
  await mkdir(dirname(resolve(output)), { recursive: true })
  await writeFile(output, bytes, { flag: 'wx', mode: 0o600 })
  return {
    written: output,
    via: 'mcp',
    sha256: actual,
    bytes: bytes.length,
    resource_uri: raw.structuredContent.resource_uri
  }
}
