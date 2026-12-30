#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { dataworkClient } from './dw-api.mjs'
import { handleAssetCommand } from './dw-assets.mjs'
import { handleCatalogCommand, handleVocabCommand } from './dw-catalog.mjs'
import { handleFaqCommand } from './dw-faq.mjs'
import {
  downloadViaMcp,
  handleDataCommand,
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
import { handleModelCommand, handleOrgCommand, handlePluginCommand } from './dw-plugins.mjs'
import { collectSearchPages, exportSearch } from './dw-search.mjs'
import { handleSourceCommand } from './dw-sources.mjs'

const help = `dw auth login|status [--oauth]
dw org list
dw model list [--capability <cap>]
dw plugin list|get <plugin-id>
dw plugin install|enable|disable|rollback <plugin-id> [--confirm]
dw plugin config <plugin-id> [--permissions a,b|--model <id>|--drafting-model <id> --review-model <id>|--contract-org <id>|--contract-access <json>|--mode shadow|enforce --evidence-gate true|false ...]
dw plugin tenant enable|disable <plugin-id> [--org <contract-org-id>]
dw plugin scope enable|disable <plugin-id> --scope-type organization|knowledge_base|conversation_path --scope-id <id>
dw plugin chart get|verify-model <id>|set-platform --allowed-models 1,2|set-tenant [--intent-model <id|none>] [--min-group-size 5]
dw plugin datadoctor status [--probe]
dw plugin semantica status|enable|disable --org <organization-id>
dw kb list [--include-fields] [--type default|custom|faq|data]
dw kb get <kb-uuid>
dw kb create <name> --org <organization-id> [--type custom|data] [--storage-policy managed|external_synced|external_reference] [--description <text>] [--via mcp|rest] [--watch]
dw kb update <kb-uuid> [--name <name>] [--description <text>] [--download-policy allow_all|evidence_pages_only|deny_members]
dw kb delete <kb-uuid> --confirm
dw kb settings get|set <kb-uuid> [--auto-publish true|false] [--wait-for-annotation true|false] [--vlm-recognition true|false|inherit] ...
dw faq list [--org <id>] [--status draft|pending|published|archived] [--query <text>] [--limit 1..200]
dw faq get <faq-id>
dw faq add --org <id> --question <text> --answer <text> [--alias <text>...] [--tag <text>...] [--status draft|pending]
dw faq update <faq-id> [--question <text>] [--answer <text>] [--alias <text>...] [--tag <text>...] [--action publish|archive|restore|merge-alias]
dw faq delete <faq-id> --confirm
dw source catalog
dw source list [--type <connector_type>] [--kb <uuid>] [--limit 1..100]
dw source get <connection-uuid>
dw source create --name <name> --type dingtalk_wiki|feishu_wiki|s3_compatible|nas_smb|nas_nfs|edge_fs --kb <uuid>
  [--storage-mode managed_blob|external_reference] [--storage-pool <id>] [--mount-path /prefix]
  [--deletion-policy keep_and_mark|auto_archive|immediate_revoke] [--config <json>|--config-file <path>]
  [--scope <json>] [--proxy-policy <json>] [--secret-env key=ENV_VAR ...] [--secret-file <path>]
dw source update <connection-uuid> [--name <name>] [--status configured|active|paused] [--storage-pool <id>]
  [--mount-path /prefix] [--deletion-policy ...] [--config <json>|--config-file <path>]
  [--scope <json>] [--proxy-policy <json>] [--secret-env key=ENV_VAR ...] [--secret-file <path>]
dw source verify <connection-uuid>
dw source delete <connection-uuid> --confirm
dw source sync <connection-uuid> --kb <uuid> [--mode incremental|full|reconcile] [--idempotency-key <key>]
dw source job <sync-job-uuid>
dw source browse <connection-uuid> [--prefix <path>] [--cursor <c>] [--limit <n>]
dw source resources <connection-uuid> [--mode remote|synced] [--space <id>] [--parent <id>] [--cursor <c>] [--limit <n>]
dw source edge-token list <connection-uuid>
dw source edge-token create <connection-uuid> --name <label> [--expires-days 90]
dw source edge-token revoke <connection-uuid> <token-uuid>
dw asset preview <kb-uuid> <doc-uuid> <ver-uuid> [--artifact manifest|cover|preview|sprite_sheet|table_preview|waveform] [-o <file>]
dw asset access <kb-uuid> <doc-uuid> <ver-uuid> [--ttl 30..3600]
dw asset media "<query>" [--kb <uuid>] [--doc <uuid>] [--media-kind video|audio] [--speaker <name>] [--start-ms <n>] [--end-ms <n>] [--limit 1..50]
dw file stage <file> --kb <uuid>
dw file upload <file...> --kb <uuid> [--via mcp|direct] [--path /dir] [--tag key=value]
  [--field key=value] [--description <text>] [--pipeline <id>] [--doc-type <type>]
  [--l0-mode auto|rule_only|force_llm] [--target-document <uuid>] [--confirm-new-version]
  [--idempotency-key <key>] [--wait] [--wait-timeout <sec>] [--publish --confirm --reason <text>]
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
dw doc read <kb-uuid> <doc-uuid> <ver-uuid> (--section <id>|--pages <a-b>|--slides <a-b>|--sheet <name>|--chunks <a-b>|--timecode <start_ms-end_ms>) [--max-chars <n>]
dw doc relations <kb-uuid> <doc-uuid> [--version <ver-uuid>] [--relation-type <type>] [--limit <n>]
dw doc link <kb-uuid> <doc-uuid> <target-doc-uuid> [--kind related|reference|supersedes|revision|supplement|renewal|derived_from|approved_by] [--version <ver-uuid>] [--target-version <ver-uuid>] [--note <text>]
dw doc unlink <kb-uuid> <doc-uuid> <relation-uuid> [--version <ver-uuid>]
dw doc duplicates <kb-uuid> [--doc <doc-uuid>] [--status pending_review|confirmed_duplicate|dismissed|all] [--scan] [--threshold 0.3..1] [--limit 1..100] [--interactive]
dw doc duplicate-resolve <kb-uuid> <candidate-id> --decision confirm|dismiss [--link-kind supersedes|revision|supplement|related] [--note <text>] (--dry-run|--confirm)
dw doc metadata <kb-uuid> <doc-uuid> [--version <ver-uuid>] [--path /dir] [--tag key=value] [--field key=value] [--description <text>] [--trigger-llm-l0]
dw doc bulk-metadata --kb <uuid> [--from-path /old] [--to-path /new] [--match-tag k=v] [--add-tag k=v] [--remove-tag k=v] [--replace-tag old=v=>new=v] [--field k=v] [--rollback-file plan.json] (--dry-run|--confirm)
dw doc publish|rollback <kb-uuid> <doc-uuid> <ver-uuid> --confirm --reason <text> [--expected-current <ver-uuid|none>]
dw doc reprocess <kb-uuid> <doc-uuid> <ver-uuid> --confirm --reason <text> [--idempotency-key <key>] [--watch]
dw doc archive|delete <kb-uuid> <doc-uuid> [ver-uuid] --confirm --reason <text> [--expected-current <ver-uuid|none>] [--confirm-historical] [--operation-id <uuid>]
dw set list [--limit 1..100]
dw set create <name> --version-id <uuid> [--version-id <uuid>...] [--description <text>]
dw set get <set-uuid>
dw set delete <set-uuid> --confirm
dw data tables [--kb <uuid>] [--limit 1..100]
dw data query --kb <uuid> (--version <uuid> | --table alias=uuid [--table alias=uuid...]) [--sheet <name>] [--sql "<SELECT ...>"] [--operation metric|group|ratio|correlation] [--aggregation count|sum|average|median|p25|p75|p90] [--group-by <col>] [--value-key <col>] [--filter <json>] [--max-rows <n>]
dw catalog policy <kb-uuid> [--virtual-path-policy auto_organize|mirror_source_then_inbox|suggest_only] [--title-policy opaque_only|skill_normalize|suggest_only|preserve_original] [--catalog-auto true|false] [--enforce-quality-gate true|false] [--confidence-threshold 0..1] [--daily-limit <n>] [--dry-run]
dw catalog pending <kb-uuid> [--source <web|cli|mcp|nas_edge>] [--limit 1..100]
dw catalog exemplars <kb-uuid> [--query <text>] [--name <file-name>] [--path <orig-path>] [--doc <exclude-doc-uuid>] [--limit 1..20]
dw catalog apply <kb-uuid> <doc-uuid> (-f suggestion.json | [--path /dir] [--title <text>] [--tag k=v] [--field k=v] [--confidence 0..1] [--tier envelope|outline|content] [--summary <text>]) [--dry-run]
dw catalog review <kb-uuid> [--limit 1..200] [--interactive]
dw catalog approve <kb-uuid> <doc-uuid> [--path /dir] [--title <text>] [--learn-alias vocab:term:raw] (--dry-run|--confirm)
dw catalog reject <kb-uuid> <doc-uuid> (--dry-run|--confirm)
dw catalog rollback <kb-uuid> <doc-uuid> [--expected-revision <uuid>] (--dry-run|--confirm)
dw vocab export --kb <uuid> [--scope all|knowledge_base|organization] [-o vocab.json]
dw vocab apply --kb <uuid> -f vocab.json [--scope knowledge_base|organization] [--dry-run]
dw vocab bind|unbind <vocab-uuid> --kb <uuid> [--dry-run]
dw vocab clone <source-vocab-uuid> --kb <uuid> [--code <code>] [--name <name>] [--dry-run]
dw vocab confirm <vocab-uuid> --kb <uuid> [--scope knowledge_base|organization] [--strict-mode true|false] (--dry-run|--confirm)
dw vocab resolve-oov <vocab-uuid> --kb <uuid> --raw <text> --action promote|alias|reject [--target-term <term-uuid>] [--scope-note <text>] [--scope knowledge_base|organization] (--dry-run|--confirm)
dw profile export --kb <uuid> [-o config.json]
dw profile apply --kb <uuid> -f config.json [--dry-run]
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
Global flags: --profile <name> --json --oauth --wait-timeout <sec> (default 600, or DATAWORK_WAIT_TIMEOUT_SECONDS)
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
    'section', 'pages', 'slides', 'sheet', 'chunks', 'timecode', 'max-chars', 'operation-id', 'kind', 'note',
    'sql', 'operation', 'aggregation', 'group-by', 'value-key', 'compare-value-key', 'target-label',
    'time-bucket', 'max-rows', 'max-groups', 'min-group-size',
    'name', 'storage-policy', 'storage-mode', 'storage-pool', 'deletion-policy',
    'config', 'config-file', 'scope', 'proxy-policy', 'secret-file', 'secret',
    'status', 'expires-days', 'artifact', 'ttl', 'doc', 'media-kind', 'speaker', 'start-ms', 'end-ms',
    'capability', 'scope-type', 'scope-id', 'permissions', 'model', 'drafting-model', 'review-model', 'summary-model',
    'contract-org', 'contract-access', 'jev-enabled', 'evidence-gate', 'citation-check', 'rerank',
    'label-verify', 'faq-quality-eval', 'policy-version', 'allowed-models', 'default-model', 'fallback-model',
    'intent-model', 'allow-fallback', 'download-policy', 'auto-publish', 'wait-for-annotation',
    'vlm-recognition', 'vlm-annotation', 'auto-annotation', 'notes-extraction', 'structured-extraction',
    'prefix', 'space', 'parent', 'question', 'answer', 'action', 'wait-timeout',
    'virtual-path-policy', 'title-policy', 'enforce-quality-gate', 'catalog-auto',
    'confidence-threshold', 'daily-limit', 'title', 'confidence', 'tier', 'summary',
    'expected-revision', 'code', 'strict-mode', 'raw', 'target-term', 'scope-note',
    'decision', 'link-kind', 'source', 'threshold'
  ]
  const booleans = [
    'oauth', 'help', 'json', 'dry-run', 'resume', 'watch', 'failed-only', 'ready-only',
    'confirm', 'explain', 'retry', 'all', 'adopt-root', 'include-fields', 'wait',
    'publish', 'confirm-new-version', 'trigger-llm-l0', 'confirm-historical', 'fold-others', 'probe',
    'interactive', 'scan'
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
      alias: { type: 'string', multiple: true },
      field: { type: 'string', multiple: true },
      'confirm-rename': { type: 'string', multiple: true },
      filter: { type: 'string', multiple: true },
      'include-field': { type: 'string', multiple: true },
      'relation-type': { type: 'string', multiple: true },
      'version-id': { type: 'string', multiple: true },
      'secret-env': { type: 'string', multiple: true },
      table: { type: 'string', multiple: true },
      limit: { type: 'string' },
      document: { type: 'string', multiple: true },
      'document-id': { type: 'string', multiple: true },
      'from-path': { type: 'string' },
      'to-path': { type: 'string' },
      'match-tag': { type: 'string', multiple: true },
      'add-tag': { type: 'string', multiple: true },
      'remove-tag': { type: 'string', multiple: true },
      'replace-tag': { type: 'string', multiple: true },
      'learn-alias': { type: 'string', multiple: true },
      'rollback-file': { type: 'string' },
      query: { type: 'string' },
      path: { type: 'string' },
      file: { type: 'string', short: 'f' },
      output: { type: 'string', short: 'o' }
    }
  })
  if (!command || options.help || command === 'help') return console.log(help)
  const multiArgCommands = new Set(['kb', 'source', 'asset', 'plugin', 'org', 'model', 'faq', 'file', 'doc', 'job', 'batch', 'download', 'set', 'data', 'catalog', 'vocab'])
  if (rest.length && !multiArgCommands.has(command))
    throw Error('Unexpected arguments. Quote multi-word queries.')
  if (command === 'ingest' && options['confirm-rename']?.some((value) => !value.includes('=>')))
    throw Error('Use --confirm-rename "old/path=>new/path"')
  const client = await dataworkClient(options)
  const print = (data) => report(data, options)
  if (command === 'status' || (command === 'auth' && ['login', 'status'].includes(sub)))
    return print(await client.tool('health_check'))
  if (command === 'org') return print(await handleOrgCommand(client, sub, rest, options))
  if (command === 'model') return print(await handleModelCommand(client, sub, rest, options))
  if (command === 'plugin') return print(await handlePluginCommand(client, sub, rest, options))
  if (command === 'faq') return print(await handleFaqCommand(client, sub, rest, options))
  if (command === 'kb') return print(await handleKbCommand(client, sub, rest, options))
  if (command === 'source') return print(await handleSourceCommand(client, sub, rest, options))
  if (command === 'asset') return print(await handleAssetCommand(client, sub, rest, options))
  if (command === 'file') return print(await handleFileCommand(client, sub, rest, options))
  if (command === 'doc') return print(await handleDocCommand(client, sub, rest, options))
  if (command === 'set') return print(await handleSetCommand(client, sub, rest, options))
  if (command === 'data') return print(await handleDataCommand(client, sub, rest, options))
  if (command === 'catalog') return print(await handleCatalogCommand(client, sub, rest, options))
  if (command === 'vocab') return print(await handleVocabCommand(client, sub, rest, options))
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
  if (['profile', 'pipeline'].includes(command)) {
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
