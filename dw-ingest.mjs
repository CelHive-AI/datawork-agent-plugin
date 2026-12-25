import { createHash } from 'node:crypto'
import { createReadStream, openAsBlob } from 'node:fs'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { directoryPath, scanDirectory } from './dw-manifest.mjs'
import { bindManifestResources, syncRootId, withSyncLock, writeSyncIndex } from './dw-sync-index.mjs'

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
export function kbPath(id) {
  if (!uuid.test(id)) throw Error('A valid --kb UUID is required')
  return 'knowledge-bases/' + id
}

async function checkpoint(dir, state) {
  await writeSyncIndex(dir, state.root_id ? 'index.json' : state.batch_id + '.json', state)
}
async function priorState(dir, id, origin, mode) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error('Invalid local batch ID')
  const legacy = id + '.json'
  for (const name of mode === 'once' ? [legacy] : ['index.json', legacy]) {
    try {
      const state = JSON.parse(await readFile(join(dir, name), 'utf8'))
      if (state.batch_id === id && state.origin === origin && Array.isArray(state.items)) return state
      if (mode === 'sync' || name === legacy) throw Error('Directory sync checkpoint does not match this target.')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return null
}
async function bounded(items, width, processItem) {
  let next = 0
  if (!Number.isSafeInteger(width) || width < 1 || width > 16) throw Error('--concurrency must be 1..16')
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < items.length) await processItem(items[next++])
    })
  )
}
const metadata = (item) => ({
  tags: item.resolved_tags,
  profile_overrides: item.resolved_fields,
  ...(item.external_resource_id ? { external_resource_id: item.external_resource_id } : {}),
  ...(item.description !== null ? { description: item.description } : {})
})

async function submit(client, root, kb, item, decision, pipeline) {
  const path = kbPath(kb)
  if (decision.action === 'skip_duplicate') return decision
  if (['metadata_only_update', 'move'].includes(decision.action)) {
    await client.send(
      path + '/documents/' + decision.document_id + '/metadata',
      {
        cli_sync: true,
        version_id: decision.version_id,
        expected_external_resource_id: decision.expected_external_resource_id,
        ...(item.external_resource_id ? { hierarchy_path: item.hierarchy_path } : {}),
        ...metadata(item)
      },
      { method: 'PATCH' }
    )
    return decision
  }
  if (!['upload_new', 'new_version'].includes(decision.action)) throw Error('Unknown preflight action')
  const file = join(root, item.relative_path)
  const info = await lstat(file)
  if (
    !info.isFile() ||
    !(await realpath(file)).startsWith(root.endsWith(sep) ? root : root + sep) ||
    info.size !== item.size ||
    info.mtimeMs !== item.mtime
  )
    throw Error('File changed during scan. Run --resume.')
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file)) digest.update(chunk)
  if (digest.digest('hex') !== item.sha256) throw Error('File content changed after scan. Run --resume.')
  const body = new FormData()
  body.set('file', await openAsBlob(file), item.file_name)
  body.set('source_system', 'cli')
  if (pipeline) body.set('pipeline_id', pipeline)
  body.set('hierarchy_path', item.hierarchy_path)
  for (const [k, v] of Object.entries(metadata(item))) {
    if (typeof v === 'string' || Object.keys(v).length)
      body.set(k, typeof v === 'string' ? v : JSON.stringify(v))
  }
  if (decision.action === 'new_version') {
    if (!uuid.test(decision.document_id)) throw Error('Missing version target')
    body.set('target_document_id', decision.document_id)
    body.set('confirm_new_version', 'true')
  }
  // Keep retries stable within a transition and distinct across predecessor versions.
  const fingerprint = hash([
    kb,
    item.hierarchy_path,
    item.file_name,
    item.sha256,
    decision.version_id,
    ...(pipeline ? [pipeline] : []),
    metadata(item)
  ])
  const { document_id, version_id, job_id, status, version_status } = await client.send(
    path + '/documents',
    body,
    { headers: { 'Idempotency-Key': 'dw-' + fingerprint } }
  )
  return { action: decision.action, document_id, version_id, job_id, status, version_status }
}

export async function ingest(client, directory, options) {
  const { mode = 'once' } = options
  if (!['once', 'sync'].includes(mode) || !directory) throw Error('Use ingest <dir> --mode once|sync')
  if (mode !== 'sync' && (options['adopt-root'] || options['confirm-rename']?.length))
    throw Error('Root adoption and rename confirmation require --mode sync')
  const root = await realpath(directory)
  const dir = join(root, '.dw-ingest-state')
  if (options['dry-run']) return ingestDirectory(client, root, dir, options)
  return withSyncLock(dir, async () => ingestDirectory(client, root, dir, options))
}

async function ingestDirectory(client, root, dir, options) {
  const { kb, mode = 'once', resume } = options
  const url = kbPath(kb)
  const mount = directoryPath(options['mount-path'] ?? '/')
  const legacy_id = hash([client.origin, kb, mount])
  const dryRun = options['dry-run']
  const root_id = mode === 'sync'
    ? await syncRootId(dir, root, { adopt: options['adopt-root'], create: !dryRun })
    : undefined
  const batch_id = root_id ? hash([client.origin, kb, mount, root_id]) : legacy_id
  const prior = await priorState(dir, batch_id, client.origin, mode) ??
    (root_id ? await priorState(dir, legacy_id, client.origin, 'once') : null)
  if (resume && !prior) throw Error('No checkpoint for this instance, directory, KB and mount')
  const pipeline = options.pipeline ?? (resume || root_id ? prior?.pipeline : undefined)
  const tags = options.tag ?? (resume || root_id ? prior?.tags : undefined)
  const description = options.description ?? (resume || root_id ? prior?.description : undefined)
  const scanned = await scanDirectory(root, { mount, tags, description, previousItems: root_id ? prior?.items : [] })
  const manifest = root_id ? bindManifestResources(scanned, prior?.items ?? [], root_id, options['confirm-rename'] ?? []) : scanned
  const paths = new Set(manifest.flatMap((item) => [item.relative_path, item.previous_relative_path]))
  const removed =
    mode === 'sync'
      ? [...new Set([...(prior?.removed ?? []), ...(prior?.items ?? []).map((i) => i.relative_path)])].filter(
          (p) => !paths.has(p)
        )
      : []
  const pendingIdentity = manifest.filter((item) => item.identity_review)
  if (pendingIdentity.length) {
    return {
      batch_id,
      root_id,
      needs_confirmation: pendingIdentity.map(({ relative_path, identity_review }) => ({ relative_path, reason: identity_review })),
      failed: []
    }
  }
  const state = {
    root_id,
    origin: client.origin,
    kb,
    mount,
    batch_id,
    removed,
    pipeline,
    tags,
    description,
    last_successful_sync_at: prior?.last_successful_sync_at,
    items: manifest,
    ...(dryRun ? {} : { sync_started_at: new Date().toISOString() })
  }
  // A checkpoint always captures the complete new manifest. Recovery verifies
  // remote admission again, even for rows that were in flight at interruption.
  if (!dryRun) await checkpoint(dir, state)
  for (let offset = 0; offset < manifest.length; offset += 50) {
    const page = manifest.slice(offset, offset + 50)
    const { items } = await client.send(url + '/ingest/preflight', {
      items: page.map((item) => ({
        file_name: item.file_name,
        hierarchy_path: item.hierarchy_path,
        ...(item.previous_hierarchy_path ? { previous_hierarchy_path: item.previous_hierarchy_path } : {}),
        ...(item.previous_file_name ? { previous_file_name: item.previous_file_name } : {}),
        sha256: item.sha256,
        ...metadata(item)
      }))
    })
    if (!Array.isArray(items) || items.length !== page.length) throw Error('Invalid preflight response')
    await bounded(
      page.map((item, index) => ({ item, decision: items[index] })),
      Number(options.concurrency ?? 4),
      async ({ item, decision }) => {
        item.action = decision.action
        if (dryRun) {
          Object.assign(item, decision)
          return
        }
        try {
          Object.assign(item, await submit(client, root, kb, item, decision, pipeline))
          delete item.previous_hierarchy_path
          delete item.previous_file_name
          delete item.previous_relative_path
          delete item.identity_review
        } catch (error) {
          item.error = error.message
        }
      }
    )
    // Resource IDs are already durable. After interruption, preflight recovers any accepted items in this page.
    if (!dryRun) await checkpoint(dir, state)
  }
  if (!dryRun) {
    state.last_sync_at = new Date().toISOString()
    const failed = manifest.some((item) => item.error)
    state.sync_status = failed ? 'partial' : 'complete'
    if (!failed) state.last_successful_sync_at = state.last_sync_at
    await checkpoint(dir, state)
  }
  return {
    batch_id,
    ...(root_id ? { root_id } : {}),
    removed,
    counts: Object.fromEntries(
      Object.entries(Object.groupBy(manifest, (i) => i.action)).map(([k, v]) => [k, v.length])
    ),
    ...(dryRun && root_id ? { items: manifest.map(({ relative_path, action, document_id, version_id }) =>
      ({ relative_path, action, document_id, version_id })) } : {}),
    failed: manifest.filter((i) => i.error).map(({ relative_path, error }) => ({ relative_path, error }))
  }
}

export async function batch(client, operation, id, options, report) {
  const dir = join(options.dir ?? '.', '.dw-ingest-state')
  const state = await priorState(dir, id, client.origin)
  if (!state) throw Error('Unknown local batch. Use --dir <original directory>.')
  kbPath(state.kb)
  if (!['status', 'retry', 'publish'].includes(operation)) throw Error('Use batch status|retry|publish')
  if (operation === 'retry' && !options['failed-only']) throw Error('Specify --failed-only')
  if (
    operation === 'publish' &&
    (!options['ready-only'] || (!options['dry-run'] && (!options.confirm || !options.reason?.trim())))
  )
    throw Error('Use --ready-only --confirm --reason <text> to publish')
  do {
    const list = []
    await bounded(state.items, Number(options.concurrency ?? 4), async (item) => {
      let job = item
      let action
      if (item.job_id) {
        job = await client.tool('get_job', { job_id: item.job_id })
        if (
          job.knowledge_base_id !== state.kb ||
          job.version_id !== item.version_id ||
          job.document_id !== item.document_id
        )
          throw Error('Job scope mismatch')
        if (operation === 'retry' && job.status === 'failed' && job.retryable) {
          action = 'retry'
          if (!options['dry-run'])
            job = { ...job, ...(await client.tool('retry_job', { job_id: item.job_id })) }
        }
        if (operation === 'publish' && job.version_status === 'ready') {
          action = 'publish'
          const target = { knowledge_base_id: state.kb, document_id: job.document_id }
          if (!options['dry-run']) {
            const current = await client.tool('get_document', target)
            if (current.latest?.version_id !== job.version_id)
              throw Error('Newer version exists for ' + item.relative_path)
            job = {
              ...job,
              ...(await client.tool('publish_document_version', {
                ...target,
                version_id: job.version_id,
                expected_current_version_id: current.current_version_id,
                confirm: true,
                reason: options.reason
              }))
            }
          }
        }
      }
      list.push({
        relative_path: item.relative_path,
        job_id: item.job_id,
        status: job.status,
        version_status: job.version_status,
        error: item.error ?? job.error_code,
        action
      })
    })
    const result = {
      batch_id: id,
      items: list.sort((a, b) => a.relative_path.localeCompare(b.relative_path))
    }
    if (
      operation !== 'status' ||
      !options.watch ||
      !list.some((i) => ['queued', 'running'].includes(i.status))
    )
      return result
    report(result)
    await sleep(3000)
  } while (true)
}
