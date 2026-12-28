// Offline editorial decisions and a durable, per-item upload journal.
// The local directory is trusted. Never store tokens, raw responses or source text here.
import { createHash } from 'node:crypto'
import { readFile, stat, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleKbCommand, stageFile } from './dw-files.mjs'
import { uuid } from './dw-ingest.mjs'
import { selectRecords } from './dw-records.mjs'
import { withSyncLock, writeSyncIndex } from './dw-sync-index.mjs'

const sha = (value) => createHash('sha256').update(value).digest('hex')
const hash = (value) => sha(JSON.stringify(value))
const valid = (x) => typeof x === 'string' && uuid.test(x)
const matchHash = (row, item) => row.source_hash?.replace(/^sha256:/, '') === item.sha256
const fresh = (s) => Date.parse(s.expires) > Date.now()

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const toCsv = (fields, rows) =>
  [fields.map(csvCell).join(','), ...rows.map((r) => fields.map((k) => csvCell(r[k])).join(','))].join('\n') + '\n'

const ALLOWED_SPEC_KEYS = new Set([
  'origin',
  'kb',
  'kbType',
  'fields',
  'key',
  'visibility',
  'operation',
  'expires',
  'records',
  'revisions',
  'hierarchyPath',
  'tags',
  'profileOverrides',
  'externalResourceIdPrefix',
  'l0Mode'
])

export function prepare(spec) {
  const {
    origin,
    kb,
    kbType,
    fields,
    key,
    visibility,
    operation,
    expires,
    records,
    hierarchyPath,
    tags,
    profileOverrides,
    externalResourceIdPrefix,
    l0Mode
  } = spec
  if (Object.keys(spec).some((k) => !ALLOWED_SPEC_KEYS.has(k))) throw Error('Unknown scope field')
  if (
    !valid(kb) ||
    !/^https?:\/\//.test(origin) ||
    new URL(origin).origin !== origin ||
    visibility !== 'kb-members' ||
    !['upload', 'publish'].includes(operation) ||
    !Number.isFinite(Date.parse(expires)) ||
    !/(Z|[+-]\d\d:\d\d)$/.test(expires) ||
    !Array.isArray(fields) ||
    !fields.every((x) => typeof x === 'string') ||
    !key ||
    !Array.isArray(records) ||
    records.length > 100
  )
    throw Error('Check origin, target, fields, key, expiry, operation and batch size')
  if (kbType !== undefined && !['custom', 'default', 'data'].includes(kbType))
    throw Error('Unsupported kbType; expected custom, default or data')
  if (hierarchyPath !== undefined && (typeof hierarchyPath !== 'string' || !hierarchyPath.startsWith('/') || hierarchyPath.includes('..')))
    throw Error('hierarchyPath must start with / and not traverse')
  if (tags !== undefined && (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string' && t.trim())))
    throw Error('tags must be an array of non-empty strings')
  if (
    profileOverrides !== undefined &&
    (!profileOverrides || typeof profileOverrides !== 'object' || Array.isArray(profileOverrides))
  )
    throw Error('profileOverrides must be an object')
  if (externalResourceIdPrefix !== undefined && (typeof externalResourceIdPrefix !== 'string' || !externalResourceIdPrefix.trim()))
    throw Error('externalResourceIdPrefix must be a non-empty string')
  if (l0Mode !== undefined && !['auto', 'rule_only', 'force_llm'].includes(l0Mode))
    throw Error('Unsupported l0Mode')

  const rows = selectRecords(records, { fields, key, confirm: true })
  const target = {
    origin,
    kb,
    visibility,
    operation,
    fields,
    key,
    expires,
    ...(kbType !== undefined ? { kbType } : {}),
    ...(hierarchyPath !== undefined ? { hierarchyPath } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(profileOverrides !== undefined ? { profileOverrides } : {}),
    ...(externalResourceIdPrefix !== undefined ? { externalResourceIdPrefix } : {}),
    ...(l0Mode !== undefined ? { l0Mode } : {})
  }
  const secretRe = /\bdw_(?:sys|oat)_|-----BEGIN .*PRIVATE KEY|\bBearer\s+\S+/i
  const entries =
    kbType === 'data'
      ? (() => {
          const bytes = toCsv(fields, rows)
          if (secretRe.test(bytes)) throw Error('Remove credential-like values')
          const sha256 = sha(bytes)
          const id = hash([origin, kb, 'data-table', fields, key])
          const name = 'table-' + id.slice(0, 16) + '.csv'
          return [
            {
              id,
              name,
              index: 1,
              sha256,
              bytes,
              rowCount: rows.length,
              query: name,
              ...(externalResourceIdPrefix ? { external_resource_id: `${externalResourceIdPrefix}:${id.slice(0, 16)}` } : {})
            }
          ]
        })()
      : rows.map((row, i) => {
          const bytes = fields.map((k) => k + ' | ' + JSON.stringify(row[k])).join('\n') + '\n'
          if (secretRe.test(bytes)) throw Error('Remove credential-like values')
          const sha256 = sha(bytes)
          const id = hash([origin, kb, key, row[key]])
          const name = 'record-' + id + '.txt'
          return {
            id,
            name,
            index: i + 1,
            sha256,
            bytes,
            query: String(row[key]).slice(0, 200),
            ...(externalResourceIdPrefix ? { external_resource_id: `${externalResourceIdPrefix}:${id.slice(0, 16)}` } : {})
          }
        })
  const items = entries.map(({ id, name, index, sha256 }) => ({ id, name, index, sha256 }))
  return { target, items, entries, review: hash([target, items]) }
}

async function preflight(client, target) {
  if (client.origin !== target.origin) throw Error('target')
  const health = await client.tool('health_check')
  const required = ['document.write']
  if (target.operation === 'publish') required.push('document.publish')
  if (
    health.mode !== 'full' ||
    health.capabilities?.ingestion !== true ||
    health.status !== 'ok' ||
    !Array.isArray(health.scope?.write_permissions) ||
    !required.every((p) => health.scope.write_permissions.includes(p))
  )
    throw Error('permissions')
  const { items } = await handleKbCommand(client, 'list', [], {})
  const kb = items.find((x) => (x.id ?? x.knowledge_base_id) === target.kb)
  const allowedTypes = target.kbType === 'data' ? ['data'] : ['custom', 'default']
  if (
    !kb ||
    kb.status !== 'active' ||
    !allowedTypes.includes(kb.type) ||
    !Array.isArray(kb.capabilities) ||
    !required.every((p) => kb.capabilities.includes(p))
  )
    throw Error('library')
}

async function stage(client, target, item, prior) {
  const dir = await mkdtemp(join(tmpdir(), 'dw-record-'))
  try {
    const file = join(dir, item.name)
    await writeFile(file, item.bytes, { flag: 'wx', mode: 0o600 })
    if (!fresh(target)) throw Error('expired')
    const result = await stageFile(
      client,
      target.kb,
      file,
      prior ? { 'target-document': prior.document_id } : {}
    )
    if (!result.upload_ref) throw Error('staging')
    return result.upload_ref
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function processItem(client, target, item, r, save) {
  const knowledge_base_id = target.kb
  const knowledge_base_ids = [target.kb]
  const publish = target.operation === 'publish'
  const guard = () => {
    if (!fresh(target)) throw Error('expired')
    if (r.decision !== 'approved') throw Error('approval')
  }
  const isDataKb = target.kbType === 'data'
  const lookup = async () => {
    if (isDataKb) {
      const page = await client.tool('list_data_tables', { knowledge_base_ids, limit: 50 })
      const tables = page.tables ?? page.items ?? []
      const found = tables.filter(
        (t) => (t.file_name ?? t.name) === item.name && (!t.knowledge_base_id || t.knowledge_base_id === target.kb)
      )
      if (found.length > 1) throw Error('conflict')
      return found[0]
    }
    const page = await client.tool('retrieve_files', { knowledge_base_ids, query: item.name, limit: 100 })
    const found = page.files.filter((f) => f.file_name === item.name)
    if (
      found.length > 1 ||
      page.next_cursor ||
      page.has_more ||
      found.some((f) => f.knowledge_base_id !== target.kb || !valid(f.document_id) || !valid(f.version_id))
    )
      throw Error('conflict')
    return found[0]
  }
  if (!r.version_id) {
    const prior = await lookup()
    if (prior && matchHash(prior, item)) {
      Object.assign(r, { document_id: prior.document_id, version_id: prior.version_id, phase: 'published' })
      delete r.upload_ref
      await save()
    } else {
      if (
        r.expected !== undefined &&
        (r.expected !== (prior?.version_id ?? null) || r.target_document !== (prior?.document_id ?? null))
      )
        throw Error('conflict')
      // Never silently replace an existing version without reviewing its exact identity.
      if (prior && (r.base?.version_id !== prior.version_id || r.base?.document_id !== prior.document_id))
        throw Error('conflict')
      if (!prior && r.base) throw Error('conflict')
      if (!r.upload_ref) {
        guard()
        r.expected = prior?.version_id ?? null
        r.target_document = prior?.document_id ?? null
        r.upload_ref = await stage(client, target, item, prior)
        r.phase = 'staged'
        await save()
      }
      guard()
      const uploaded = await client.tool('upload_document', {
        knowledge_base_id,
        upload_ref: r.upload_ref,
        idempotency_key: 'rec-' + hash([item.id, item.sha256, r.expected]),
        ...(target.hierarchyPath ? { hierarchy_path: target.hierarchyPath } : {}),
        ...(target.tags?.length ? { tags: target.tags } : {}),
        ...(target.profileOverrides ? { profile_overrides: target.profileOverrides } : {}),
        ...(item.external_resource_id ? { external_resource_id: item.external_resource_id } : {}),
        ...(target.l0Mode ? { l0_mode: target.l0Mode } : {}),
        ...(prior ? { target_document_id: prior.document_id, confirm_new_version: true } : {})
      })
      if (
        !valid(uploaded.document_id) ||
        !valid(uploaded.version_id) ||
        (prior && prior.document_id !== uploaded.document_id) ||
        (uploaded.knowledge_base_id && uploaded.knowledge_base_id !== knowledge_base_id)
      )
        throw Error('conflict')
      Object.assign(r, {
        document_id: uploaded.document_id,
        version_id: uploaded.version_id,
        job_id: uploaded.job_id,
        phase: uploaded.version_status === 'ready' ? 'ready' : 'processing'
      })
      delete r.upload_ref
      await save()
    }
  }
  const { document_id, version_id } = r
  const doc = { knowledge_base_id, document_id }
  if (r.phase === 'processing') {
    if (!valid(r.job_id)) throw Error('processing')
    const job = await client.tool('get_job', { job_id: r.job_id })
    if (
      (job.document_id && job.document_id !== document_id) ||
      (job.version_id && job.version_id !== version_id) ||
      (job.knowledge_base_id && job.knowledge_base_id !== knowledge_base_id)
    )
      throw Error('conflict')
    if (['queued', 'running'].includes(job.status)) return
    if (job.version_status !== 'ready' && job.pipeline_stages?.publication !== 'ready')
      throw Error('processing')
    r.phase = 'ready'
    await save()
  }
  if (!publish) return
  if (r.phase === 'ready') {
    const current = (await client.tool('get_document', doc)).current_version_id ?? null
    if (current !== version_id) {
      if (current !== r.expected) throw Error('conflict')
      guard()
      await client.tool('publish_document_version', {
        ...doc,
        version_id,
        confirm: true,
        expected_current_version_id: current,
        reason: 'Reviewed business record'
      })
    }
    r.phase = 'published'
    await save()
  }
  const check = await client.tool('get_document', doc)
  if (check.current_version_id !== version_id) throw Error('readback')
  if (isDataKb) {
    const tbl = await lookup()
    const tblVersion = tbl?.version_id
    const rowCount = tbl?.row_count ?? tbl?.safeTableProfile?.row_count
    if (!tbl || tblVersion !== version_id || (rowCount !== undefined && rowCount !== item.rowCount))
      throw Error('readback')
    r.phase = 'verified'
    r.table_verified = true
    return
  }
  const file = await lookup()
  if (file?.version_id !== version_id || file.document_id !== document_id || !matchHash(file, item))
    throw Error('readback')
  const response = await client.tool('retrieve', {
    knowledge_base_ids,
    version_ids: [version_id],
    query: item.query
  })
  const hit = response.citations?.find(
    (c) =>
      c.knowledge_base_id === knowledge_base_id &&
      c.document_id === document_id &&
      c.version_id === version_id &&
      matchHash(c, item) &&
      c.excerpt?.includes(item.query) &&
      c.citation_id
  )
  if (!hit) throw Error('readback')
  r.phase = 'verified'
  r.citation_id = hit.citation_id
}

export async function receipts(action, args, options, connect) {
  if (
    !['plan', 'approve', 'reject', 'revoke', 'run', 'status'].includes(action) ||
    args.length !== 1 ||
    !options.dir ||
    (options.field && !['approve', 'revoke', 'reject'].includes(action)) ||
    Object.keys(options).some((k) => !['confirm', 'key', 'dir', 'field', 'profile', 'json'].includes(k))
  )
    throw Error('Use receipts ACTION spec.json --dir PRIVATE_DIR')
  const file = args[0]
  if ((await stat(file)).size > 16 * 1024 * 1024) throw Error('Use up to 16 MiB')
  let spec
  try {
    spec = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    throw Error('Invalid local spec')
  }
  const plan = prepare(spec)
  const { review, target, entries, items } = plan
  const base = spec.revisions ?? {}
  for (const [index, prior] of Object.entries(base)) {
    if (
      !items.some((i) => String(i.index) === index) ||
      !valid(prior?.document_id) ||
      !valid(prior?.version_id) ||
      Object.keys(prior).length !== 2
    )
      throw Error('Invalid revision target')
  }
  const token = hash([review, base])
  return withSyncLock(options.dir, async () => {
    const name = token + '.json'
    let state
    try {
      state = JSON.parse(await readFile(join(options.dir, name), 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT' || action !== 'plan') throw Error('Plan and review the current scope first')
      state = {
        review: token,
        receipts: items.map((i) => ({ ...i, decision: 'pending', phase: 'local', base: base[i.index] })),
        events: []
      }
    }
    if (
      state.review !== token ||
      state.receipts.length !== items.length ||
      state.receipts.some(
        (r, i) =>
          r.index !== i + 1 ||
          r.id !== items[i].id ||
          r.sha256 !== items[i].sha256 ||
          hash(r.base ?? null) !== hash(base[i + 1] ?? null)
      )
    )
      throw Error('Invalid journal')
    const save = () => writeSyncIndex(options.dir, name, state)
    if (action === 'plan') await save()
    else if (action !== 'status') {
      if (!options.confirm || options.key !== token) throw Error('Confirm the exact reviewed scope')
      if (action !== 'run') {
        const indexes = options.field ?? []
        if (!indexes.length || !indexes.every((k) => items.some((i) => String(i.index) === k)))
          throw Error('Select reviewed row numbers')
        if (action === 'approve' && !fresh(target)) throw Error('Expired')
        for (const r of state.receipts)
          if (indexes.includes(String(r.index)))
            r.decision = { approve: 'approved', reject: 'rejected', revoke: 'revoked' }[action]
        state.events.push({ action, indexes, at: new Date().toISOString() })
        await save()
      } else {
        if (options.field) throw Error('Run the approved subset only')
        const pending = state.receipts.filter(
          (r) =>
            r.decision === 'approved' &&
            r.phase !== 'verified' &&
            !(target.operation === 'upload' && r.phase === 'ready')
        )
        let client
        if (pending.length && fresh(target)) {
          try {
            const candidate = await connect({ profile: options.profile })
            await preflight(candidate, target)
            client = candidate
          } catch {
            /* no login, no target fallback */
          }
        }
        for (const r of pending) {
          delete r.issue
          if (!fresh(target)) r.issue = 'expired'
          else if (!client) r.issue = 'check_session_scope_or_target'
          else {
            try {
              await processItem(client, target, entries[r.index - 1], r, save)
            } catch (error) {
              r.issue =
                r.phase === 'published'
                  ? 'published_unverified'
                  : ['conflict', 'processing', 'expired', 'approval'].includes(error.message)
                    ? error.message
                    : 'reconcile_or_retry'
            }
          }
          await save()
        }
      }
    }
    return {
      review: token,
      target,
      expired: !fresh(target),
      receipts: state.receipts.map(({ upload_ref, ...publicFields }) => publicFields)
    }
  })
}
