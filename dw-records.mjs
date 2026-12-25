// Local preflight only. No DataWork credentials or source-plugin context required.
import { readFile, stat, writeFile } from 'node:fs/promises'

const sensitive = /password|passwd|secret|credential|authorization|cookie|api[_ -]?key|private[_ -]?key|token|密码|密钥|令牌/i
const missing = (v) => v == null || (typeof v === 'string' && !v.trim())
const scalar = (v) => typeof v === 'string' || typeof v === 'boolean' ||
  (Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v)))

export function inspectRecords(rows, key) {
  if (!Array.isArray(rows) || rows.length > 10000 ||
      rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r)))
    throw Error('Expected a JSON array of up to 10000 record objects')
  const fields = new Map()
  const seen = new Map()
  const duplicates = []
  const invalidKeys = []
  for (const [index, row] of rows.entries()) {
    for (const [name, value] of Object.entries(row)) {
      if (!name.trim() || name.length > 200 || /[\u0000-\u001f]/.test(name))
        throw Error('Invalid column name')
      if (!fields.has(name)) fields.set(name, { types: new Set(), present: 0 })
      const column = fields.get(name)
      if (!missing(value)) {
        column.present++
        column.types.add(scalar(value) ? typeof value : 'unsupported')
      }
    }
    if (key !== undefined) {
      const value = Object.hasOwn(row, key) ? row[key] : null
      if (missing(value) || !scalar(value) || typeof value === 'boolean') invalidKeys.push(index + 1)
      else {
        const id = String(value).trim()
        if (seen.has(id)) duplicates.push([seen.get(id), index + 1])
        else seen.set(id, index + 1)
      }
    }
  }
  if (key !== undefined && !fields.has(key)) throw Error('Unknown business key')
  return {
    count: rows.length,
    columns: [...fields].map(([name, field]) => ({
      name, types: [...field.types].sort(), missing: rows.length - field.present,
      conflict: field.types.size > 1, restricted: sensitive.test(name)
    })),
    ...(key === undefined ? {} : { key, duplicates, invalidKeys })
  }
}

export function selectRecords(rows, { fields, key, confirm }) {
  if (!confirm || !fields?.length || new Set(fields).size !== fields.length || !rows.length)
    throw Error('Select distinct fields on nonempty data and confirm the reviewed scope')
  const report = inspectRecords(rows, key)
  if (key !== undefined && (!fields.includes(key) || report.duplicates.length || report.invalidKeys.length))
    throw Error('Include a unique, complete business key or resolve key conflicts first')
  const byName = new Map(report.columns.map((field) => [field.name, field]))
  for (const name of fields) {
    const item = byName.get(name)
    if (!item || item.restricted || item.conflict || item.types.length !== 1 || item.types.includes('unsupported'))
      throw Error('Resolve unknown, sensitive, empty, nested or mixed fields before selection')
  }
  return rows.map((row) => Object.fromEntries(fields.map((name) =>
    [name, Object.hasOwn(row, name) ? row[name] : null])))
}

export async function localRecords(action, paths, options) {
  const allowed = action === 'inspect' ? ['key','json'] : ['key','json','include-field','confirm','output']
  if (!['inspect','select'].includes(action) || paths.length !== 1 ||
      Object.keys(options).some((k) => !allowed.includes(k)))
    throw Error('Use records inspect|select with one local JSON file and local options only')
  const info = await stat(paths[0])
  if (!info.isFile() || info.size > 16 * 1024 * 1024) throw Error('Use a local file up to 16 MiB')
  let rows
  try { rows = JSON.parse(await readFile(paths[0], 'utf8')) }
  catch { throw Error('Cannot read a valid JSON array') }
  if (action === 'inspect') return inspectRecords(rows, options.key)
  if (!options.output) throw Error('Provide a new output path with --output')
  const fields = options['include-field']
  const selected = selectRecords(rows, { fields, key: options.key, confirm: options.confirm })
  await writeFile(options.output, JSON.stringify(selected, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  return { count: selected.length, fields, uploaded: false }
}
