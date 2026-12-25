function csvValue(value) {
  const text = Array.isArray(value)
    ? value.join('; ')
    : typeof value === 'object' && value !== null
      ? JSON.stringify(value)
      : String(value ?? '')
  const safe = /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function exportSearch(files, format) {
  if (format === 'json') return JSON.stringify(files, null, 2) + '\n'
  if (format === 'jsonl') return files.map((file) => JSON.stringify(file)).join('\n') + (files.length ? '\n' : '')
  if (format !== 'csv') throw Error('Use --format json, jsonl, or csv')
  const headers = [...new Set(files.flatMap((file) => Object.keys(file)))]
  const lines = [headers.map(csvValue).join(',')]
  for (const file of files) lines.push(headers.map((key) => csvValue(file[key])).join(','))
  return lines.join('\r\n') + '\r\n'
}

export async function collectSearchPages(fetchPage, args, { all = false } = {}) {
  const files = []
  const seenCursors = new Set()
  let cursor = args.cursor
  let firstPage
  let expectedSnapshot = null
  let pageCount = 0
  do {
    const page = await fetchPage({ ...args, ...(cursor ? { cursor } : {}) })
    firstPage ??= page
    if (page.snapshot_id) {
      if (expectedSnapshot && page.snapshot_id !== expectedSnapshot) {
        throw Error('File search snapshot changed across pages; restart search without cursor')
      }
      expectedSnapshot ??= page.snapshot_id
    }
    files.push(...(page.files ?? []))
    pageCount += 1
    cursor = page.next_cursor
    if (!all || !cursor) break
    if (seenCursors.has(cursor)) throw Error('Pagination cursor repeated before search completed')
    seenCursors.add(cursor)
  } while (cursor)
  return {
    ...firstPage,
    ...(expectedSnapshot ? { snapshot_id: expectedSnapshot, snapshot_status: 'valid' } : {}),
    files,
    returned_count: files.length,
    page_count: pageCount,
    complete: !cursor,
    has_more: Boolean(cursor),
    next_cursor: cursor ?? null
  }
}
