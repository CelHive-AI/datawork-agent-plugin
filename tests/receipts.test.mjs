import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { receipts, prepare } from '../dw-receipts.mjs'

const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const origin = 'https://test.invalid'
const spec = {
  origin,
  kb: id(1),
  fields: ['ref', 'title'],
  key: 'ref',
  visibility: 'kb-members',
  operation: 'publish',
  expires: '2099-01-01T00:00:00Z',
  records: [
    { ref: 'alpha', title: 'A' },
    { ref: 'beta', title: 'B' }
  ]
}

async function fixture(t, input = spec) {
  const dir = await mkdtemp(join(tmpdir(), 'receipts-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'spec.json')
  await writeFile(file, JSON.stringify(input))
  const flags = {}
  const calls = []
  const docs = new Map()
  const entries = prepare(input).entries
  const client = {
    origin,
    async send(path, form) {
      calls.push('stage')
      const item = entries.find((x) => x.name === form.get('file').name)
      assert.equal(await form.get('file').text(), item.bytes)
      return { upload_ref: 'stage-' + item.index }
    },
    async tool(name, params) {
      calls.push(name)
      const permissions = ['document.write', 'document.publish']
      const doc = docs.get(params?.document_id)
      switch (name) {
        case 'health_check':
          return {
            status: 'ok',
            mode: 'full',
            capabilities: { ingestion: true },
            scope: { write_permissions: flags.deny ? [] : permissions }
          }
        case 'list_knowledge_bases':
          return { items: [{ id: spec.kb, status: 'active', type: 'custom', capabilities: permissions }] }
        case 'retrieve_files':
          return {
            files: [...docs.values()]
              .filter((r) => r.current_version_id && r.file_name === params.query)
              .map((r) => ({ ...r, version_id: r.current_version_id }))
          }
        case 'upload_document': {
          const i = Number(params.upload_ref.split('-')[1])
          assert.ok(params.idempotency_key.startsWith('rec-'))
          const item = entries[i - 1]
          const row = {
            knowledge_base_id: spec.kb,
            document_id: id(i + 1),
            version_id: id(i + 10),
            file_name: item.name,
            source_hash: item.sha256,
            job_id: id(i + 20)
          }
          if (params.target_document_id) {
            assert.equal(params.confirm_new_version, true)
            assert.equal(params.target_document_id, row.document_id)
            row.current_version_id = docs.get(row.document_id).current_version_id
          }
          if (flags.conflict) row.current_version_id = id(45)
          docs.set(row.document_id, row)
          return row
        }
        case 'get_job':
          return flags.busy ? { status: 'running' } : { status: 'done', version_status: 'ready' }
        case 'get_document':
          return doc
        case 'publish_document_version':
          assert.equal(params.expected_current_version_id, doc.current_version_id ?? null)
          doc.current_version_id = params.version_id
          if (flags.timeout) throw Error('uncertain result')
          return {}
        case 'retrieve': {
          const file = [...docs.values()].find((r) => r.version_id === params.version_ids[0])
          return {
            citations: [
              {
                ...file,
                citation_id: 'cite',
                excerpt: params.query,
                source_hash: flags.corrupt === params.query ? 'invalid' : file.source_hash
              }
            ]
          }
        }
        default:
          throw Error('unexpected call')
      }
    }
  }
  const plan = await receipts('plan', [file], { dir })
  const call = (action, ...field) =>
    receipts(
      action,
      [file],
      { dir, key: plan.review, confirm: true, ...(field.length ? { field } : {}) },
      async () => client
    )
  return { call, calls, flags, file, plan, client, docs }
}

test('pending, rejected and revoked rows stay local, changed target or content requires fresh review', async (t) => {
  const { call, calls, file, plan } = await fixture(t)
  assert.equal(plan.receipts[0].decision, 'pending')
  await call('run')
  await call('reject', '1')
  await call('approve', '2')
  await call('revoke', '2')
  await call('run')
  assert.equal(calls.length, 0)
  for (const delta of [
    { kb: id(40) },
    { records: [{ ref: 'alpha', title: 'changed' }] },
    { operation: 'upload' },
    { fields: ['ref'] },
    { expires: '2098-01-01T00:00:00Z' }
  ]) {
    await writeFile(file, JSON.stringify({ ...spec, ...delta }))
    await assert.rejects(call('run'), /review/)
  }
  assert.throws(() => prepare({ ...spec, fields: ['ref', 'password'] }))
  assert.throws(() => prepare({ ...spec, visibility: 'everyone' }))
})

test('partial approval, failed readback then verification without republishing', async (t) => {
  const { call, calls, flags } = await fixture(t)
  await call('approve', '1')
  let r = await call('run')
  assert.deepEqual(
    r.receipts.map((x) => x.phase),
    ['verified', 'local']
  )
  await call('approve', '2')
  flags.corrupt = 'beta'
  r = await call('run')
  assert.equal(r.receipts[1].issue, 'published_unverified')
  flags.corrupt = null
  r = await call('run')
  await call('run')
  assert.equal(r.receipts[1].phase, 'verified')
  for (const op of ['stage', 'publish_document_version', 'upload_document'])
    assert.equal(calls.filter((n) => n === op).length, 2)
  assert.doesNotMatch(JSON.stringify(r), /stage-|alpha|beta/)
})

test('unknown permissions, processing and timeout after publication resume from checkpoints', async (t) => {
  const { call, calls, flags, client } = await fixture(t)
  await call('approve', '1', '2')
  flags.deny = true
  await call('run')
  flags.deny = false
  client.origin = 'https://other.invalid'
  await call('run')
  assert.ok(!calls.includes('stage'))
  client.origin = origin
  flags.busy = true
  assert.equal((await call('run')).receipts[0].phase, 'processing')
  flags.busy = false
  flags.timeout = true
  assert.equal((await call('run')).receipts[0].issue, 'reconcile_or_retry')
  flags.timeout = false
  assert.equal((await call('run')).receipts[0].phase, 'verified')
  assert.equal(calls.filter((x) => x === 'publish_document_version').length, 2)
  assert.equal(calls.filter((x) => x === 'stage').length, 2)
})

test('conflict and expiry fail closed, upload-only does not publish', async (t) => {
  const a = await fixture(t)
  a.flags.conflict = true
  await a.call('approve', '1')
  assert.equal((await a.call('run')).receipts[0].issue, 'conflict')
  assert.ok(!a.calls.includes('publish_document_version'))
  const b = await fixture(t, { ...spec, expires: '2020-01-01T00:00:00Z' })
  await assert.rejects(b.call('approve', '1'), /Expired/)
  const c = await fixture(t, { ...spec, operation: 'upload' })
  await c.call('approve', '1')
  assert.equal((await c.call('run')).receipts[0].phase, 'ready')
  assert.ok(!c.calls.includes('publish_document_version'))
})

test('an existing document needs explicit version binding and is updated in place', async (t) => {
  const prior = { document_id: id(2), version_id: id(40) }
  function addPrior(f) {
    f.docs.set(prior.document_id, {
      ...prior,
      knowledge_base_id: spec.kb,
      current_version_id: prior.version_id,
      file_name: f.plan.receipts[0].name,
      source_hash: 'older'
    })
  }
  const a = await fixture(t)
  addPrior(a)
  await a.call('approve', '1')
  assert.equal((await a.call('run')).receipts[0].issue, 'conflict')
  assert.ok(!a.calls.includes('stage'))
  const b = await fixture(t, { ...spec, revisions: { 1: prior } })
  addPrior(b)
  await b.call('approve', '1')
  const r = (await b.call('run')).receipts[0]
  assert.equal(r.phase, 'verified')
  assert.equal(r.document_id, prior.document_id)
  assert.notEqual(r.version_id, prior.version_id)
  assert.equal(r.expected, prior.version_id)
})

test('CLI offline review requires confirmation and has no credential fallback', async (t) => {
  const { file, plan } = await fixture(t)
  const { spawnSync } = await import('node:child_process')
  const { dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const cli = (action, ...flags) =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('../dw.mjs', import.meta.url)),
        'receipts',
        action,
        file,
        '--dir',
        dirname(file),
        '--json',
        ...flags
      ],
      { encoding: 'utf8', env: {} }
    )
  assert.equal(JSON.parse(cli('plan').stdout).review, plan.review)
  assert.equal(cli('approve', '--field', '1', '--key', plan.review).status, 1)
  assert.equal(cli('approve', '--field', '1', '--key', plan.review, '--confirm').status, 0)
  assert.equal(
    JSON.parse(cli('run', '--key', plan.review, '--confirm').stdout).receipts[0].issue,
    'check_session_scope_or_target'
  )
})

test('supports kbType=data CSV snapshot upload with list_data_tables verification and metadata passthrough', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'receipts-data-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dataSpec = {
    origin,
    kb: id(99),
    kbType: 'data',
    fields: ['ref', 'title'],
    key: 'ref',
    visibility: 'kb-members',
    operation: 'publish',
    expires: '2099-01-01T00:00:00Z',
    hierarchyPath: '/tables/intel',
    tags: ['dept:strategy'],
    profileOverrides: { department: 'strategy' },
    externalResourceIdPrefix: 'fm:table',
    l0Mode: 'rule_only',
    records: [
      { ref: 'alpha', title: 'A, Inc.' },
      { ref: 'beta', title: 'B' }
    ]
  }
  const file = join(dir, 'data-spec.json')
  await writeFile(file, JSON.stringify(dataSpec))
  const entries = prepare(dataSpec).entries
  assert.equal(entries.length, 1)
  assert.ok(entries[0].name.endsWith('.csv'))
  assert.ok(entries[0].bytes.includes('"A, Inc."'))

  let capturedUploadParams = null
  const docs = new Map()
  const client = {
    origin,
    async send() {
      return { upload_ref: 'stage-1' }
    },
    async tool(name, params) {
      const permissions = ['document.write', 'document.publish']
      switch (name) {
        case 'health_check':
          return { status: 'ok', mode: 'full', capabilities: { ingestion: true }, scope: { write_permissions: permissions } }
        case 'list_knowledge_bases':
          return { items: [{ id: dataSpec.kb, status: 'active', type: 'data', capabilities: permissions }] }
        case 'list_data_tables':
          return {
            tables: [...docs.values()]
              .filter((d) => d.current_version_id)
              .map((d) => ({
                knowledge_base_id: dataSpec.kb,
                document_id: d.document_id,
                version_id: d.current_version_id,
                file_name: d.file_name,
                row_count: 2
              }))
          }
        case 'upload_document': {
          capturedUploadParams = params
          const row = {
            knowledge_base_id: dataSpec.kb,
            document_id: id(101),
            version_id: id(102),
            file_name: entries[0].name,
            source_hash: entries[0].sha256,
            job_id: id(103),
            version_status: 'ready'
          }
          docs.set(row.document_id, row)
          return row
        }
        case 'get_document':
          return docs.get(params.document_id)
        case 'publish_document_version':
          docs.get(params.document_id).current_version_id = params.version_id
          return {}
        default:
          throw Error('unexpected tool: ' + name)
      }
    }
  }
  const plan = await receipts('plan', [file], { dir })
  await receipts('approve', [file], { dir, key: plan.review, confirm: true, field: ['1'] })
  const res = await receipts('run', [file], { dir, key: plan.review, confirm: true }, async () => client)
  assert.equal(res.receipts[0].phase, 'verified')
  assert.equal(res.receipts[0].table_verified, true)
  assert.equal(capturedUploadParams.hierarchy_path, '/tables/intel')
  assert.deepEqual(capturedUploadParams.tags, ['dept:strategy'])
  assert.deepEqual(capturedUploadParams.profile_overrides, { department: 'strategy' })
  assert.equal(capturedUploadParams.l0_mode, 'rule_only')
  assert.ok(capturedUploadParams.external_resource_id.startsWith('fm:table:'))
})
