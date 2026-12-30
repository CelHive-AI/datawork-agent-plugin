import { readFile, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { kbPath } from './dw-ingest.mjs'
import { directoryPath, readMetadata } from './dw-manifest.mjs'

const UUID_RE = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

function requireUuid(value, label) {
  if (!value || !UUID_RE.test(String(value))) throw Error(`Expected UUID for ${label}`)
  return String(value)
}

function parseBoolFlag(raw, label) {
  if (raw === undefined) return undefined
  if (raw === true || raw === 'true') return true
  if (raw === false || raw === 'false') return false
  throw Error(`${label} must be true or false`)
}

function parseTags(rawList) {
  if (!rawList?.length) return undefined
  return rawList.map((entry) => {
    const str = String(entry).trim()
    const eq = str.indexOf('=')
    if (eq > 0) return `${str.slice(0, eq).trim()}:${str.slice(eq + 1).trim()}`
    return str
  })
}

function parseFields(rawList) {
  if (!rawList?.length) return undefined
  const fields = {}
  for (const entry of rawList) {
    const eq = String(entry).indexOf('=')
    if (eq <= 0) throw Error(`Invalid --field "${entry}"; expected key=value`)
    const key = String(entry).slice(0, eq).trim()
    const val = String(entry).slice(eq + 1).trim()
    if (!fields[key]) fields[key] = val
    else fields[key] = Array.isArray(fields[key]) ? [...fields[key], val] : [fields[key], val]
  }
  return fields
}

function parseLearnAliases(rawList) {
  if (!rawList?.length) return undefined
  return rawList.map((entry) => {
    const parts = String(entry).split(':')
    if (parts.length < 3) {
      throw Error(`Invalid --learn-alias "${entry}"; expected <vocab_uuid>:<term_uuid>:<raw_value>`)
    }
    const [vocabulary_id, term_id, ...rest] = parts
    const raw_value = rest.join(':').trim()
    if (!raw_value) throw Error(`Invalid --learn-alias "${entry}"; raw_value cannot be empty`)
    return {
      vocabulary_id: requireUuid(vocabulary_id, 'learn-alias vocabulary_id'),
      term_id: requireUuid(term_id, 'learn-alias term_id'),
      raw_value
    }
  })
}

async function createPromptIO(io) {
  if (io?.ask) {
    return {
      ask: io.ask,
      write: io.write ?? ((line) => process.stderr.write(`${line}\n`)),
      close: () => {}
    }
  }
  if (!process.stdin.isTTY) {
    throw Error('--interactive requires an interactive TTY terminal (omit --interactive for non-interactive JSON output)')
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  return {
    ask: (question) => rl.question(question),
    write: (line) => process.stderr.write(`${line}\n`),
    close: () => rl.close()
  }
}

/**
 * Interactive HITL review loop for pending async cataloging suggestions (virtual path,
 * logical title, candidate tags, OOV terms). Non-interactive by default; runs TTY loop
 * only when `--interactive` is passed.
 */
export async function runInteractiveCatalogReview(client, knowledgeBaseId, items, io) {
  const prompt = await createPromptIO(io)
  const summary = {
    knowledge_base_id: knowledgeBaseId,
    reviewed: 0,
    approved: 0,
    rejected: 0,
    skipped: 0,
    oov_resolved: 0,
    actions: []
  }
  try {
    if (!items.length) {
      prompt.write('No pending catalog review items.')
      return summary
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]
      prompt.write(`\n[${i + 1}/${items.length}] ${item.file_name} (doc: ${item.document_id})`)
      prompt.write(`  Original path : ${item.original_path}`)
      prompt.write(`  Current L1    : ${item.hierarchy_path}`)
      if (item.suggested_virtual_path) {
        prompt.write(`  Suggested L1  : ${item.suggested_virtual_path}`)
      }
      prompt.write(`  Current title : ${item.display_title ?? item.file_name}`)
      if (item.suggested_title) {
        prompt.write(`  Suggested name: ${item.suggested_title}`)
      }
      prompt.write(
        `  Confidence    : ${item.catalog_confidence ?? 'n/a'} (tier: ${item.catalog_reasoning_tier ?? 'n/a'})`
      )
      const oovCandidates = (item.candidate_tags ?? []).filter((t) => !t.term_id)
      const knownCandidates = (item.candidate_tags ?? []).filter((t) => t.term_id)
      if (knownCandidates.length) {
        prompt.write(
          `  Candidate tags: ${knownCandidates.map((t) => `${t.vocabulary_code}:${t.raw_value}`).join(', ')}`
        )
      }
      if (oovCandidates.length) {
        prompt.write(
          `  OOV new terms : ${oovCandidates.map((t) => `${t.vocabulary_code}:${t.raw_value}`).join(', ')}`
        )
      }

      const answer = (
        await prompt.ask('Action? [a]pprove / [e]dit path|title / [r]eject / [s]kip / [q]uit: ')
      )
        .trim()
        .toLowerCase()

      if (answer === 'q' || answer === 'quit') break
      if (answer === 's' || answer === 'skip' || !answer) {
        summary.skipped += 1
        continue
      }
      if (answer === 'r' || answer === 'reject') {
        const res = await client.tool('resolve_catalog_review', {
          knowledge_base_id: knowledgeBaseId,
          document_id: item.document_id,
          ...(item.version_id ? { version_id: item.version_id } : {}),
          action: 'reject'
        })
        summary.reviewed += 1
        summary.rejected += 1
        summary.actions.push({ document_id: item.document_id, action: 'reject', result: res })
        continue
      }
      if (answer === 'a' || answer === 'approve' || answer === 'e' || answer === 'edit') {
        let approved_virtual_path = item.suggested_virtual_path || undefined
        let approved_title = item.suggested_title || undefined
        if (answer === 'e' || answer === 'edit') {
          const customPath = (
            await prompt.ask(`  Virtual path [${approved_virtual_path ?? item.hierarchy_path}]: `)
          ).trim()
          if (customPath) approved_virtual_path = directoryPath(customPath)
          const customTitle = (
            await prompt.ask(`  Logical title [${approved_title ?? item.display_title ?? item.file_name}]: `)
          ).trim()
          if (customTitle) approved_title = customTitle
        }

        // Optional HITL OOV term resolution inline
        for (const oov of oovCandidates) {
          const oovDecision = (
            await prompt.ask(
              `  OOV "${oov.vocabulary_code}:${oov.raw_value}" -> [p]romote / [i]gnore / [s]kip? `
            )
          )
            .trim()
            .toLowerCase()
          if (oovDecision === 'p' || oovDecision === 'promote') {
            await client.send(kbPath(knowledgeBaseId) + '/configuration', {
              operation: 'vocab.resolve_oov',
              vocabulary_id: oov.vocabulary_id,
              raw_value: oov.raw_value,
              action: 'promote'
            })
            summary.oov_resolved += 1
          } else if (oovDecision === 'i' || oovDecision === 'ignore') {
            await client.send(kbPath(knowledgeBaseId) + '/configuration', {
              operation: 'vocab.resolve_oov',
              vocabulary_id: oov.vocabulary_id,
              raw_value: oov.raw_value,
              action: 'reject'
            })
            summary.oov_resolved += 1
          }
        }

        const res = await client.tool('resolve_catalog_review', {
          knowledge_base_id: knowledgeBaseId,
          document_id: item.document_id,
          ...(item.version_id ? { version_id: item.version_id } : {}),
          action: 'approve',
          ...(approved_virtual_path ? { approved_virtual_path } : {}),
          ...(approved_title ? { approved_title } : {})
        })
        summary.reviewed += 1
        summary.approved += 1
        summary.actions.push({ document_id: item.document_id, action: 'approve', result: res })
      } else {
        summary.skipped += 1
      }
    }
    return summary
  } finally {
    prompt.close()
  }
}

/**
 * Interactive HITL review loop for cross-document near-duplicate / suspected revision candidates.
 */
export async function runInteractiveDuplicateReview(client, knowledgeBaseId, items, io) {
  const prompt = await createPromptIO(io)
  const summary = {
    knowledge_base_id: knowledgeBaseId,
    reviewed: 0,
    confirmed: 0,
    dismissed: 0,
    skipped: 0,
    actions: []
  }
  try {
    if (!items.length) {
      prompt.write('No pending duplicate/revision candidates.')
      return summary
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]
      prompt.write(
        `\n[${i + 1}/${items.length}] ${item.source_file_name} <-> ${item.target_file_name} (score: ${item.similarity_score}, type: ${item.match_type})`
      )
      prompt.write(`  Candidate ID  : ${item.id}`)
      prompt.write(`  Source doc    : ${item.source_document_id}`)
      prompt.write(`  Target doc    : ${item.target_document_id}`)

      const answer = (
        await prompt.ask(
          'Action? [s]upersedes / [v]revision / [d]uplicate-only / [i]gnore(dismiss) / [k]skip / [q]uit: '
        )
      )
        .trim()
        .toLowerCase()

      if (answer === 'q' || answer === 'quit') break
      if (answer === 'k' || answer === 'skip' || !answer) {
        summary.skipped += 1
        continue
      }
      if (answer === 'i' || answer === 'ignore' || answer === 'dismiss') {
        const res = await client.tool('resolve_duplicate_candidate', {
          knowledge_base_id: knowledgeBaseId,
          candidate_id: item.id,
          decision: 'dismissed'
        })
        summary.reviewed += 1
        summary.dismissed += 1
        summary.actions.push({ candidate_id: item.id, decision: 'dismissed', result: res })
        continue
      }
      const linkMap = {
        s: 'supersedes',
        supersedes: 'supersedes',
        v: 'revision',
        revision: 'revision',
        d: undefined,
        duplicate: undefined
      }
      if (answer in linkMap) {
        const link_relation_kind = linkMap[answer]
        const res = await client.tool('resolve_duplicate_candidate', {
          knowledge_base_id: knowledgeBaseId,
          candidate_id: item.id,
          decision: 'confirmed_duplicate',
          ...(link_relation_kind ? { link_relation_kind } : {})
        })
        summary.reviewed += 1
        summary.confirmed += 1
        summary.actions.push({
          candidate_id: item.id,
          decision: 'confirmed_duplicate',
          ...(link_relation_kind ? { link_relation_kind } : {}),
          result: res
        })
      } else {
        summary.skipped += 1
      }
    }
    return summary
  } finally {
    prompt.close()
  }
}

export async function handleCatalogCommand(client, sub, rest, options, io) {
  const [arg1, arg2] = rest
  if (sub === 'policy') {
    const kb = requireUuid(arg1 ?? options.kb, 'kb_uuid')
    const payload = {
      operation: 'catalog.policy',
      ...(options['virtual-path-policy'] ? { virtual_path_policy: options['virtual-path-policy'] } : {}),
      ...(options['title-policy'] ? { title_policy: options['title-policy'] } : {}),
      ...(options['enforce-quality-gate'] !== undefined
        ? { enforce_chunk_quality_gate: parseBoolFlag(options['enforce-quality-gate'], '--enforce-quality-gate') }
        : {}),
      ...(options['catalog-auto'] !== undefined
        ? { catalog_auto_enabled: parseBoolFlag(options['catalog-auto'], '--catalog-auto') }
        : {}),
      ...(options['confidence-threshold'] !== undefined
        ? { catalog_confidence_threshold: Number(options['confidence-threshold']) }
        : {}),
      ...(options['daily-limit'] !== undefined ? { catalog_daily_limit: Number(options['daily-limit']) } : {})
    }
    if (options['dry-run']) return { dry_run: true, knowledge_base_id: kb, proposed: payload }
    return client.send(kbPath(kb) + '/configuration', payload)
  }

  if (sub === 'pending') {
    const kb = requireUuid(arg1 ?? options.kb, 'kb_uuid')
    return client.tool('list_pending_catalog_files', {
      knowledge_base_id: kb,
      ...(options.source ? { source_system: options.source } : {}),
      ...(options.limit ? { limit: Number(options.limit) } : {})
    })
  }

  if (sub === 'exemplars') {
    const kb = requireUuid(arg1 ?? options.kb, 'kb_uuid')
    return client.tool('find_catalog_exemplars', {
      knowledge_base_id: kb,
      ...(options.query ? { query: options.query } : {}),
      ...(options.name ? { file_name: options.name } : {}),
      ...(options.path ? { original_path: options.path } : {}),
      ...(options.doc ? { exclude_document_id: requireUuid(options.doc, '--doc') } : {}),
      ...(options.limit ? { limit: Number(options.limit) } : {})
    })
  }

  if (sub === 'review') {
    const kb = requireUuid(arg1 ?? options.kb, 'kb_uuid')
    const queue = await client.tool('list_catalog_review_queue', {
      knowledge_base_id: kb,
      ...(options.limit ? { limit: Number(options.limit) } : {})
    })
    if (!options.interactive) return queue
    return runInteractiveCatalogReview(client, kb, queue.items ?? [], io)
  }

  if (sub === 'apply') {
    const kb = requireUuid(arg1 ?? options.kb, 'kb_uuid')
    const docId = requireUuid(arg2 ?? options.doc, 'document_id')
    let suggestion
    if (options.file) {
      suggestion = JSON.parse(await readFile(options.file, 'utf8'))
    } else {
      suggestion = {
        ...(options.path ? { suggested_virtual_path: directoryPath(options.path) } : {}),
        ...(options.title ? { suggested_title: options.title } : {}),
        ...(parseTags(options.tag) ? { tags: parseTags(options.tag) } : {}),
        ...(parseFields(options.field) ? { profile_fields: parseFields(options.field) } : {}),
        confidence: options.confidence !== undefined ? Number(options.confidence) : 0.9,
        reasoning_tier: options.tier ?? 'envelope',
        ...(options.summary ? { reasoning_summary: options.summary } : {})
      }
    }
    const payload = {
      knowledge_base_id: kb,
      document_id: docId,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {}),
      ...suggestion
    }
    if (options['dry-run']) return { dry_run: true, proposed: payload }
    return client.tool('apply_catalog_suggestion', payload)
  }

  if (sub === 'approve' || sub === 'reject') {
    const kb = requireUuid(arg1 ?? options.kb, 'kb_uuid')
    const docId = requireUuid(arg2 ?? options.doc, 'document_id')
    const payload = {
      knowledge_base_id: kb,
      document_id: docId,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {}),
      action: sub,
      ...(sub === 'approve' && options.path ? { approved_virtual_path: directoryPath(options.path) } : {}),
      ...(sub === 'approve' && options.title ? { approved_title: options.title } : {}),
      ...(sub === 'approve' && parseLearnAliases(options['learn-alias'])
        ? { learn_aliases: parseLearnAliases(options['learn-alias']) }
        : {})
    }
    if (options['dry-run']) return { dry_run: true, proposed: payload }
    if (!options.confirm) throw Error(`dw catalog ${sub} requires --confirm (or --dry-run to preview)`)
    return client.tool('resolve_catalog_review', payload)
  }

  if (sub === 'rollback') {
    const kb = requireUuid(arg1 ?? options.kb, 'kb_uuid')
    const docId = requireUuid(arg2 ?? options.doc, 'document_id')
    const payload = {
      knowledge_base_id: kb,
      document_id: docId,
      ...(options.version ? { version_id: requireUuid(options.version, '--version') } : {}),
      ...(options['expected-revision']
        ? { expected_catalog_revision: requireUuid(options['expected-revision'], '--expected-revision') }
        : {})
    }
    if (options['dry-run']) return { dry_run: true, proposed: payload }
    if (!options.confirm) throw Error('dw catalog rollback requires --confirm (or --dry-run to preview)')
    return client.tool('rollback_catalog_suggestion', payload)
  }

  throw Error('Use dw catalog policy|pending|exemplars|apply|review|approve|reject|rollback')
}

export async function handleVocabCommand(client, sub, rest, options) {
  const url = kbPath(options.kb) + '/configuration'
  if (sub === 'export') {
    const scope = options.scope
    const { revision: _rev, ...current } = await client.send(url, {
      operation: 'vocab.export',
      ...(scope ? { scope } : {})
    })
    delete current.request_id
    if (options.output) {
      await writeFile(options.output, JSON.stringify(current, null, 2) + '\n', { mode: 0o600 })
      return { exported: options.output, count: current.vocabularies?.length ?? 0 }
    }
    return current
  }
  if (sub === 'apply') {
    if (!options.file) throw Error('dw vocab apply requires -f <vocab.json>')
    const draft = readMetadata(await readFile(options.file, 'utf8'), true)
    const payload = {
      vocabularies: draft.vocabularies ?? draft,
      ...(options.scope ? { scope: options.scope } : {})
    }
    if (options['dry-run']) {
      const { revision: _rev, ...current } = await client.send(url, {
        operation: 'vocab.export',
        ...(options.scope ? { scope: options.scope } : {})
      })
      delete current.request_id
      return { current, proposed: payload }
    }
    return client.send(url, { ...payload, operation: 'vocab.apply' })
  }
  if (sub === 'bind' || sub === 'unbind') {
    const vocabulary_id = requireUuid(rest[0], 'vocab_uuid')
    const payload = { operation: 'vocab.bind', vocabulary_id, action: sub }
    if (options['dry-run']) return { dry_run: true, proposed: payload }
    return client.send(url, payload)
  }
  if (sub === 'clone') {
    const source_vocabulary_id = requireUuid(rest[0], 'source_vocab_uuid')
    const payload = {
      operation: 'vocab.clone',
      source_vocabulary_id,
      ...(options.code ? { code: options.code } : {}),
      ...(options.name ? { name: options.name } : {})
    }
    if (options['dry-run']) return { dry_run: true, proposed: payload }
    return client.send(url, payload)
  }
  if (sub === 'confirm') {
    const vocabulary_id = requireUuid(rest[0], 'vocab_uuid')
    const payload = {
      operation: 'vocab.confirm',
      vocabulary_id,
      scope: options.scope ?? 'knowledge_base',
      strict_mode: parseBoolFlag(options['strict-mode'], '--strict-mode') ?? true
    }
    if (options['dry-run']) return { dry_run: true, proposed: payload }
    if (!options.confirm) throw Error('dw vocab confirm requires --confirm (or --dry-run to preview)')
    return client.send(url, payload)
  }
  if (sub === 'resolve-oov') {
    const vocabulary_id = requireUuid(rest[0], 'vocab_uuid')
    if (!options.raw?.trim()) throw Error('dw vocab resolve-oov requires --raw <term>')
    if (!['promote', 'alias', 'reject'].includes(options.action)) {
      throw Error('dw vocab resolve-oov requires --action promote|alias|reject')
    }
    const payload = {
      operation: 'vocab.resolve_oov',
      vocabulary_id,
      scope: options.scope ?? 'knowledge_base',
      raw_value: options.raw.trim(),
      action: options.action,
      ...(options['target-term'] ? { target_term_id: requireUuid(options['target-term'], '--target-term') } : {}),
      ...(options['scope-note'] ? { scope_note: options['scope-note'] } : {})
    }
    if (options['dry-run']) return { dry_run: true, proposed: payload }
    if (!options.confirm) throw Error('dw vocab resolve-oov requires --confirm (or --dry-run to preview)')
    return client.send(url, payload)
  }
  throw Error('Use dw vocab export|apply|bind|unbind|clone|confirm|resolve-oov')
}

export async function handleDuplicatesCommand(client, kbArg, options, io) {
  const kb = requireUuid(kbArg ?? options.kb, 'kb_uuid')
  const list = await client.tool('list_duplicate_candidates', {
    knowledge_base_id: kb,
    ...(options.doc ? { document_id: requireUuid(options.doc, '--doc') } : {}),
    ...(options.status ? { status: options.status } : {}),
    ...(options.scan ? { scan: true } : {}),
    ...(options.threshold !== undefined ? { threshold: Number(options.threshold) } : {}),
    ...(options.limit ? { limit: Number(options.limit) } : {})
  })
  if (!options.interactive) return list
  return runInteractiveDuplicateReview(client, kb, list.items ?? [], io)
}

export async function handleDuplicateResolveCommand(client, kbArg, candArg, options) {
  const kb = requireUuid(kbArg ?? options.kb, 'kb_uuid')
  if (!candArg?.trim()) throw Error('dw doc duplicate-resolve requires <candidate-id>')
  const decisionMap = {
    confirm: 'confirmed_duplicate',
    confirmed_duplicate: 'confirmed_duplicate',
    dismiss: 'dismissed',
    dismissed: 'dismissed'
  }
  const decision = decisionMap[options.decision ?? options.action]
  if (!decision) throw Error('Use --decision confirm|dismiss')
  const payload = {
    knowledge_base_id: kb,
    candidate_id: String(candArg).trim(),
    decision,
    ...(options['link-kind'] ? { link_relation_kind: options['link-kind'] } : {}),
    ...(options.note !== undefined ? { note: options.note } : {})
  }
  if (options['dry-run']) return { dry_run: true, proposed: payload }
  if (!options.confirm) throw Error('dw doc duplicate-resolve requires --confirm (or --dry-run to preview)')
  return client.tool('resolve_duplicate_candidate', payload)
}
