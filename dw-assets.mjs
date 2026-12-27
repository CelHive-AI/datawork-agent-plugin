import { kbPath, uuid } from './dw-ingest.mjs'

const PREVIEW_ARTIFACTS = new Set(['manifest', 'cover', 'preview', 'sprite_sheet', 'table_preview', 'waveform'])
const MEDIA_KINDS = new Set(['video', 'audio'])

function requireUuid(value, label) {
  if (!value || !uuid.test(value)) throw Error(`A valid ${label} UUID is required`)
  return value
}

export async function handleAssetCommand(client, sub, args, options) {
  if (sub === 'preview') {
    const [kb, docId, verId] = args
    requireUuid(kb, 'knowledge_base_id')
    requireUuid(docId, 'document_id')
    requireUuid(verId, 'version_id')
    const artifact = options.artifact ?? 'manifest'
    if (!PREVIEW_ARTIFACTS.has(artifact)) {
      throw Error(`Unsupported --artifact "${artifact}". Allowed: ${[...PREVIEW_ARTIFACTS].join(', ')}`)
    }
    const path = `${kbPath(kb)}/documents/${docId}/versions/${verId}/preview?artifact=${encodeURIComponent(artifact)}`
    if (artifact === 'manifest') {
      return client.get(path)
    }
    if (!options.output) {
      throw Error(`Binary preview artifact "${artifact}" requires -o <output-path>`)
    }
    return client.downloadRaw(path, options.output)
  }

  if (sub === 'access') {
    const [kb, docId, verId] = args
    requireUuid(kb, 'knowledge_base_id')
    requireUuid(docId, 'document_id')
    requireUuid(verId, 'version_id')
    const params = new URLSearchParams()
    if (options.ttl !== undefined) {
      const ttl = Number(options.ttl)
      if (!Number.isInteger(ttl) || ttl < 30 || ttl > 3600) {
        throw Error('--ttl must be an integer between 30 and 3600 seconds')
      }
      params.set('ttl_seconds', String(ttl))
    }
    const qs = params.toString()
    return client.get(`${kbPath(kb)}/documents/${docId}/versions/${verId}/access${qs ? `?${qs}` : ''}`)
  }

  if (sub === 'media') {
    const [query] = args
    if (!query || !query.trim()) {
      throw Error('Use dw asset media "<query>" [--kb <uuid>] [--doc <uuid>] [--media-kind video|audio] [--speaker <name>] [--start-ms <n>] [--end-ms <n>] [--limit 1..50]')
    }
    if (options['media-kind'] && !MEDIA_KINDS.has(options['media-kind'])) {
      throw Error('Use --media-kind video|audio')
    }
    const payload = {
      query: query.trim(),
      ...(options.kb ? { knowledge_base_ids: [requireUuid(options.kb, '--kb')] } : {}),
      ...(options.doc ? { document_id: requireUuid(options.doc, '--doc') } : {}),
      ...(options['media-kind'] ? { media_kind: options['media-kind'] } : {}),
      ...(options.speaker ? { speaker: options.speaker } : {}),
      ...(options['start-ms'] !== undefined ? { start_ms_min: Number(options['start-ms']) } : {}),
      ...(options['end-ms'] !== undefined ? { end_ms_max: Number(options['end-ms']) } : {}),
      ...(options.limit !== undefined ? { limit: Number(options.limit) } : {})
    }
    return client.send('media/segments/search', payload)
  }

  throw Error('Use dw asset preview|access|media')
}
