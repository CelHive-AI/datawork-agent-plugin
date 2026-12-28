#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { dataworkClient } from './dw-api.mjs'
import {
  downloadViaMcp,
  handleDocCommand,
  handleEvidenceCommand,
  handleFileCommand,
  handleJobCommand,
  handleKbCommand,
  handleRemoteBatch,
  handleSetCommand
} from './dw-files.mjs'
import { batch, ingest, kbPath } from './dw-ingest.mjs'
import { directoryPath, readMetadata } from './dw-manifest.mjs'
import { collectSearchPages, exportSearch } from './dw-search.mjs'

const help = `dw receipts plan|status <spec.json> --dir <private-dir>
dw receipts approve|reject|revoke <spec.json> --dir <private-dir> --field <row-number> --key <review> --confirm
dw receipts run <spec.json> --dir <private-dir> --key <review> --confirm
dw records inspect <records.json> [--key <column>]
dw records select <records.json> --include-field <column> [--include-field <column> ...] [--key <column>] --confirm -o <new.json>
dw auth login|status [--oauth]
dw kb list [--include-fields] [--type default|custom|faq|data]
dw kb create <name> --org <organization-id> [--description <text>] [--watch]
dw file stage <file> --kb <uuid>
dw file upload <file...> --kb <uuid> [--via mcp|direct] [--path /dir] [--tag key=value]
  [--field key=value] [--description <text>] [--pipeline <id>] [--doc-type <type>]
  [--l0-mode auto|rule_only|force_llm] [--target-document <uuid>] [--confirm-new-version]
  [--idempotency-key <key>] [--wait] [--publish --confirm --reason <text>]
dw ingest <dir> --kb <uuid> [--mount-path /prefix] [--tag key=value] [--description text]
  [--mode once|sync] [--pipeline <id>] [--concurrency 1..16] [--resume] [--adopt-root]
  [--confirm-rename old/path=>new/path] [--dry-run]
dw batch status <id> [--watch] [--dir <dir>]
dw batch retry <id> --failed-only [--dir <dir>]
dw batch publish <id> --ready-only --confirm --reason <text> [--dir <dir>]
dw batch remote <kb-uuid> <batch-uuid> [--watch]
dw job status|retry|cancel <job-uuid> [--watch]
dw doc get|versions <kb-uuid> <doc-uuid>
dw doc outline <kb-uuid> <doc-uuid> [--version <ver-uuid>]
dw doc read <kb-uuid> <doc-uuid> <ver-uuid> (--section <id>|--pages <a-b>|--slides <a-b>|--sheet <name>|--chunks <a-b>) [--max-chars <n>]
dw doc relations <kb-uuid> <doc-uuid> [--version <ver-uuid>] [--relation-type <type>] [--limit <n>]
dw doc link <kb-uuid> <doc-uuid> <target-doc-uuid> [--kind related|reference|supersedes|revision|supplement|renewal] [--version <ver-uuid>] [--target-version <ver-uuid>] [--note <text>]
dw doc unlink <kb-uuid> <doc-uuid> <relation-uuid> [--version <ver-uuid>]
dw doc metadata <kb-uuid> <doc-uuid> [--version <ver-uuid>] [--path /dir] [--tag key=value] [--field key=value] [--description <text>] [--trigger-llm-l0]
dw doc bulk-metadata --kb <uuid> [--from-path /old] [--to-path /new] [--match-tag k=v] [--add-tag k=v] [--remove-tag k=v] [--replace-tag old=v=>new=v] [--field k=v] [--rollback-file plan.json] (--dry-run|--confirm)
dw doc publish|rollback <kb-uuid> <doc-uuid> <ver-uuid> --confirm --reason <text> [--expected-current <ver-uuid|none>]
dw doc reprocess <kb-uuid> <doc-uuid> <ver-uuid> --confirm --reason <text> [--idempotency-key <key>] [--watch]
dw doc archive|delete <kb-uuid> <doc-uuid> [ver-uuid] --confirm --reason <text> [--expected-current <ver-uuid|none>] [--confirm-historical] [--operation-id <uuid>]
dw set list [--limit 1..100]
dw set create <name> --version-id <uuid> [--version-id <uuid>...] [--description <text>]
dw set get <set-uuid>
dw set delete <set-uuid> --confirm
dw vocab|profile export --kb <uuid> [-o config.json]
dw vocab|profile apply --kb <uuid> -f config.json [--dry-run]
dw profile backfill --kb <uuid> --document-id <uuid> [--document-id <uuid>] [--retry] [--dry-run]
dw profile status --kb <uuid> --document-id <uuid> [--document-id <uuid>]
dw pipeline export --kb <uuid> [-o config.json]
dw pipeline apply --kb <uuid> -f config.json [--dry-run]
dw download <kb-uuid> <document-uuid> <version-uuid> -o source.bin [--via rest|mcp]
dw evidence "<query>" --version-id <uuid> [--version-id <uuid>...]
dw tree|search|retrieve [query] [--kb <uuid>] [--path /prefix] [--tag key=value]
  [--filter field:operator:value] [--limit 1..100] [--cursor <token>] [--all]
  [--include-field <key>] [--format json|jsonl|csv] [-o <path>]
  [--explain] [--document <uuid>]
Global flags: --profile <name> --json --oauth
Use DATAWORK_ORIGIN and DATAWORK_SYSTEM_TOKEN. No token is written to disk.`

function condition(input) {
  if (input.startsWith('{')) return JSON.parse(input)
  const [field, operator, ...rest] = input.split(':')
  if (!operator) throw Error('Expected --filter field:operator:value or a JSON object')
  const raw = rest.join(':')
  return { field, operator, ...(rest.length ? { value: raw.startsWith('[') ? JSON.parse(raw) : raw } : {}) }
}
function report(data, options) {
  if (!options.json && options.explain) {
    if (data.scope_summary) console.log('Scope', JSON.stringify(data.scope_summary))
    if (data.zero_hit_diagnostics) console.log('Zero hits', JSON.stringify(data.zero_hit_diagnostics))
    for (const item of data.diagnostics?.documents ?? []) console.log(item.document_id, item.reason)
    if (data.diagnostics?.scores?.length) console.table(data.diagnostics.scores)
    data = Object.fromEntries(
      Object.entries(data).filter(
        ([key]) => !['diagnostics', 'scope_summary', 'zero_hit_diagnostics'].includes(key)
      )
    )
  }
  console.log(JSON.stringify(data, null, options.json ? 0 : 2))
}

async function main() {
  const strings = [
    'kb', 'mount-path', 'description', 'concurrency', 'profile', 'mode', 'dir', 'reason',
    'cursor', 'format', 'pipeline', 'org', 'type', 'via', 'doc-type', 'l0-mode',
    'target-document', 'target-version', 'idempotency-key', 'version', 'expected-current',
    'section', 'pages', 'slides', 'sheet', 'chunks', 'max-chars', 'operation-id', 'kind', 'note', 'key'
  ]
  const booleans = [
    'oauth', 'help', 'json', 'dry-run', 'resume', 'watch', 'failed-only', 'ready-only',
    'confirm', 'explain', 'retry', 'all', 'adopt-root', 'include-fields', 'wait',
    'publish', 'confirm-new-version', 'trigger-llm-l0', 'confirm-historical'
  ]
  const {
    positionals: [command, sub, ...rest],
    values: options
  } = parseArgs({
    allowPositionals: true,
    options: {
      ...Object.fromEntries(strings.map((k) => [k, { type: 'string' }])),
      ...Object.fromEntries(booleans.map((k) => [k, { type: 'boolean' }])),
      tag: { type: 'string', multiple: true },
      field: { type: 'string', multiple: true },
      'confirm-rename': { type: 'string', multiple: true },
      filter: { type: 'string', multiple: true },
      'include-field': { type: 'string', multiple: true },
      'relation-type': { type: 'string', multiple: true },
      'version-id': { type: 'string', multiple: true },
      limit: { type: 'string' },
      document: { type: 'string', multiple: true },
      'document-id': { type: 'string', multiple: true },
      'from-path': { type: 'string' },
      'to-path': { type: 'string' },
      'match-tag': { type: 'string', multiple: true },
      'add-tag': { type: 'string', multiple: true },
      'remove-tag': { type: 'string', multiple: true },
      'replace-tag': { type: 'string', multiple: true },
      'rollback-file': { type: 'string' },
      query: { type: 'string' },
      path: { type: 'string' },
      file: { type: 'string', short: 'f' },
      output: { type: 'string', short: 'o' }
    }
  })
  if (!command || options.help || command === 'help') return console.log(help)
  if (command === 'receipts') {
    const { receipts } = await import('./dw-receipts.mjs')
    return report(await receipts(sub, rest, options, dataworkClient), options)
  }
  if (command === 'records') {
    const { localRecords } = await import('./dw-records.mjs')
    return report(await localRecords(sub, rest, options), options)
  }
  const multiArgCommands = new Set(['kb', 'file', 'doc', 'job', 'batch', 'download', 'set'])
  if (rest.length && !multiArgCommands.has(command))
    throw Error('Unexpected arguments. Quote multi-word queries.')
  if (command === 'ingest' && options['confirm-rename']?.some((value) => !value.includes('=>')))
    throw Error('Use --confirm-rename "old/path=>new/path"')
  const client = await dataworkClient(options)
  const print = (data) => report(data, options)
  if (command === 'status' || (command === 'auth' && ['login', 'status'].includes(sub)))
    return print(await client.tool('health_check'))
  if (command === 'kb') return print(await handleKbCommand(client, sub, rest, options))
  if (command === 'file') return print(await handleFileCommand(client, sub, rest, options))
  if (command === 'doc') return print(await handleDocCommand(client, sub, rest, options))
  if (command === 'set') return print(await handleSetCommand(client, sub, rest, options))
  if (command === 'job') return print(await handleJobCommand(client, sub, rest, options))
  if (command === 'evidence') return print(await handleEvidenceCommand(client, sub, options))
  if (command === 'ingest') {
    const result = await ingest(client, sub, options)
    if (result.failed.length || result.needs_confirmation?.length) process.exitCode = 2
    return print(result)
  }
  if (command === 'batch') {
    if (sub === 'remote') return print(await handleRemoteBatch(client, rest[0], rest[1], options))
    if (rest.length > 1) throw Error('Unexpected arguments for dw batch')
    return print(await batch(client, sub, rest[0], options, print))
  }
  if (['vocab', 'profile', 'pipeline'].includes(command)) {
    const url = kbPath(options.kb) + '/configuration'
    if (command === 'profile' && (sub === 'backfill' || sub === 'status')) {
      const document_ids = options['document-id'] ?? []
      if (!document_ids.length || document_ids.some(value => !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)))
        throw Error('Use --document-id with one or more document UUIDs')
      if (sub === 'status') {
        return print(await client.send(url, { operation: 'profile.status', document_ids }))
      }
      const proposal = { operation: 'profile.backfill', document_ids, retry: Boolean(options.retry) }
      if (options['dry-run']) return print({ dry_run: true, proposed: proposal })
      return print(await client.send(url, proposal))
    }
    const { revision, ...current } = await client.send(url, { operation: command + '.export' })
    delete current.request_id
    if (sub === 'export') {
      if (options.output)
        return writeFile(options.output, JSON.stringify(current, null, 2) + '\n', { mode: 0o600 })
      return print(current)
    }
    if (sub !== 'apply' || !options.file) throw Error('Use export or apply -f <config.json>')
    const draft = readMetadata(await readFile(options.file, 'utf8'), true)
    const payload = command === 'pipeline'
      ? { config: draft.config ?? draft }
      : command === 'profile'
        ? { profile: draft.profile ?? draft }
        : { vocabularies: draft.vocabularies ?? draft }
    if (options['dry-run']) return print({ current, proposed: payload })
    const request = { ...payload, operation: command + '.apply' }
    if (command !== 'vocab') request.expected_revision = revision
    return print(await client.send(url, request))
  }
  if (command === 'download') {
    const [docId, versionId, ...extra] = rest
    if (!sub || !docId || !versionId || extra.length || !options.output)
      throw Error('Use dw download <kb> <document> <version> -o <path> [--via rest|mcp]')
    const via = options.via ?? 'rest'
    if (!['rest', 'mcp'].includes(via)) throw Error('Use --via rest or --via mcp')
    if (via === 'mcp') return print(await downloadViaMcp(client, sub, docId, versionId, options.output))
    return print(
      await client.download(
        kbPath(sub) + '/documents/' + docId + '/versions/' + versionId + '/source',
        options.output
      )
    )
  }
  const tools = new Map([
    ['tree', 'browse_knowledge_tree'],
    ['retrieve', 'retrieve'],
    ['search', 'retrieve_files']
  ])
  if (!tools.has(command)) throw Error('Unknown command. Use dw --help.')
  if (command === 'tree' && sub) throw Error('tree does not accept a query')
  if (command !== 'retrieve' && (options.explain || options.document))
    throw Error('--explain and --document require retrieve')
  const searchArgs = {
    knowledge_base_ids: options.kb ? [options.kb] : undefined,
    path_prefix: options.path && directoryPath(options.path),
    tags: options.tag && { all: options.tag.map((t) => t.replace('=', ':')) },
    filters: options.filter?.map(condition),
    query: sub,
    ...(command === 'search' ? {
      limit: options.limit ? Number(options.limit) : undefined,
      cursor: options.cursor,
      include_fields: options.kb && options['include-field']?.length
        ? { [options.kb]: options['include-field'] }
        : undefined
    } : {}),
    include_diagnostics: options.explain || (options.document ? true : undefined),
    explain_document_ids: options.document
  }
  if (command === 'search') {
    if (options.limit && (!Number.isInteger(Number(options.limit)) || Number(options.limit) < 1 || Number(options.limit) > 100))
      throw Error('--limit must be an integer from 1 to 100')
    if (options['include-field']?.length && !options.kb)
      throw Error('--include-field requires --kb')
    const result = await collectSearchPages((args) => client.tool('retrieve_files', args), searchArgs, { all: options.all })
    const format = options.format ?? 'json'
    if (!['json', 'jsonl', 'csv'].includes(format)) throw Error('Use --format json, jsonl, or csv')
    const output = format === 'json'
      ? JSON.stringify(result, null, options.json ? 0 : 2) + '\n'
      : exportSearch(result.files, format)
    if (options.output) await writeFile(options.output, output, { flag: 'wx', mode: 0o600 })
    if (!options.output && (options.json || format === 'json'))
      process.stdout.write(output)
    else
      console.error(JSON.stringify({ matched_total: result.matched_total, returned_count: result.returned_count, page_count: result.page_count, has_more: result.has_more, next_cursor: result.next_cursor }))
    if (!options.output && !(options.json || format === 'json')) process.stdout.write(output)
    return
  }
  if (options.all || options.cursor || options.limit || options['include-field'] || options.format)
    throw Error('--all, --cursor, --limit, --include-field, and --format require search')
  const result = await client.tool(tools.get(command), searchArgs)
  print(result)
}

main().catch((error) => {
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: error.message }) : error.message)
  process.exitCode = 1
})
