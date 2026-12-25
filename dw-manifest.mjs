import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open, readFile, readdir } from 'node:fs/promises'
import { join, matchesGlob, posix } from 'node:path'

const supported = /\.(md|markdown|txt|csv|tsv|html?|jsonl?|xlsx|pdf|docx?|pptx?|png|jpe?g|jp2|webp|gif|bmp)$/i

// A deliberately bounded YAML subset. Reject unrecognized constructs rather
// than silently dropping ignore rules or accepting executable/custom tags.
export function readMetadata(text, typed = false) {
  text = text.replace(/^\uFEFF/, '').trimEnd()
  if (typed && text.length > 2097152) throw Error('Config exceeds 2 MiB')
  if (!typed && text.length > 65536) throw Error('Metadata exceeds 64 KiB')
  if (text.trimStart().startsWith('{')) return JSON.parse(text)
  function split(value, delimiter) {
    const parts = []
    let depth = 0,
      quote = '',
      start = 0
    for (let i = 0; i < value.length; i++) {
      const c = value[i]
      if (quote) {
        if (quote === '"' && c === '\\') i++
        else if (quote === c) quote = ''
      } else if (c === '"' || c === "'") quote = c
      else if (c === '[' || c === '{') depth++
      else if (c === ']' || c === '}') depth--
      else if (depth === 0 && c === delimiter && (c !== '#' || !i || /\s/.test(value[i - 1]))) {
        parts.push(value.slice(start, i).trim())
        if (c === '#') return parts
        start = i + 1
      }
    }
    if (depth || quote) throw Error('Unbalanced metadata quotes or brackets')
    return [...parts, value.slice(start).trim()]
  }
  function scalar(value, depth = 0) {
    if (!value || depth > 16 || /^[&!|>]/.test(value)) throw Error('Unsupported YAML scalar')
    if (value.startsWith('"')) return JSON.parse(value)
    if (value.startsWith("'")) return value.slice(1, -1).replaceAll("''", "'")
    if (value.startsWith('[') || value.startsWith('{')) {
      const parts = split(value.slice(1, -1), ',').filter(Boolean)
      if (value.startsWith('[')) return parts.map((v) => scalar(v, depth + 1))
      const obj = Object.create(null)
      for (const pair of parts) {
        const [key, ...rest] = split(pair, ':')
        const name = scalar(key, depth + 1)
        if (Object.hasOwn(obj, name)) throw Error('Duplicate metadata key')
        obj[name] = scalar(rest.join(':'), depth + 1)
      }
      return obj
    }
    if (typed && /^(true|false|null|-?(0|[1-9]\d*)(\.\d+)?)$/.test(value)) return JSON.parse(value)
    return value
  }
  const lines = []
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*\t/.test(raw)) throw Error('Use spaces to indent YAML')
    const indent = raw.length - raw.trimStart().length
    const [line] = split(raw.trimStart(), '#')
    if (!line || line === '---' || line === '...') continue
    if (/^- +[\w-]+:(?:\s|$)/.test(line)) {
      lines.push({ indent, line: '-' }, { indent: indent + 2, line: line.slice(1).trimStart() })
    } else lines.push({ indent, line })
  }
  let cursor = 0
  function parse(indent, depth) {
    if (depth > 16) throw Error('Metadata nesting too deep')
    const list = /^-( |$)/.test(lines[cursor]?.line)
    const result = list ? [] : Object.create(null)
    while (lines[cursor]?.indent === indent) {
      const { line } = lines[cursor++]
      const pair = list ? line.match(/^-(?:\s+(.*))?$/) : line.match(/^([\w.-]+):(?:\s+(.*))?$/)
      if (!pair) throw Error('Invalid YAML metadata. Use key: value, indented maps or lists.')
      const value = pair.at(-1)
      const item = value
        ? scalar(value)
        : lines[cursor]?.indent > indent
          ? parse(lines[cursor].indent, depth + 1)
          : undefined
      if (item === undefined) throw Error('Metadata value is required')
      if (list) result.push(item)
      else {
        if (Object.hasOwn(result, pair[1])) throw Error('Duplicate metadata key')
        result[pair[1]] = item
      }
    }
    return result
  }
  const result = parse(0, 0)
  if (cursor !== lines.length || Array.isArray(result)) throw Error('Invalid metadata indentation')
  return result
}

const atom = (value) => {
  if (!['string', 'boolean', 'number'].includes(typeof value) || !String(value).trim())
    throw Error('Expected a non-empty metadata value')
  return String(value).trim()
}
function attributes(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Expected a metadata object')
  const fields = Object.create(null),
    tags = Object.create(null)
  if (data.fields && (typeof data.fields !== 'object' || Array.isArray(data.fields)))
    throw Error('fields must be a map')
  for (const [key, v] of Object.entries(data.fields ?? {}))
    fields[key] = Array.isArray(v) ? v.map(atom) : atom(v)
  if (Array.isArray(data.tags)) {
    for (const value of data.tags.map(atom)) {
      const [key, ...rest] = value.split(/[:=]/)
      const tag = rest.length ? key + ':' + rest.join(':') : key
      tags[key] ??= []
      tags[key].push(tag)
    }
  } else if (data.tags && typeof data.tags !== 'object') throw Error('tags must be a map or list')
  else
    for (const [key, v] of Object.entries(data.tags ?? {}))
      tags[key] = [v].flat().map((x) => key + ':' + atom(x))
  return { tags, fields, ...(data.description != null ? { description: atom(data.description) } : {}) }
}
const merge = (base, next) => ({
  ...base,
  ...next,
  tags: { ...base.tags, ...next.tags },
  fields: { ...base.fields, ...next.fields }
})

async function markdownMetadata(file) {
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(65536)
    const { bytesRead } = await handle.read(buffer)
    const text = buffer
      .subarray(0, bytesRead)
      .toString('utf8')
      .replace(/^\uFEFF/, '')
    if (!/^---\s*\r?\n/.test(text)) return {}
    const block = text.match(/^---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*\r?$/m)
    if (!block) throw Error('Unclosed or oversized Markdown frontmatter')
    return readMetadata(block[1])
  } finally {
    await handle.close()
  }
}

export function directoryPath(input) {
  const parts = input
    .normalize('NFC')
    .replaceAll('\\', '/')
    .split('/')
    .map((x) => x.trim())
    .filter(Boolean)
  if (parts.some((p) => p === '.' || p === '..' || /[\p{Cc}]|%(?:2e|2f|5c|00|25)/iu.test(p)))
    throw Error('Unsafe virtual path')
  return '/' + parts.join('/')
}

export async function scanDirectory(root, { mount = '/', tags = [], description, previousItems = [] } = {}) {
  const manifest = [],
    seen = new Set(),
    flags = attributes({ tags, description }),
    priorByPath = new Map(previousItems.map((item) => [item.relative_path, item]))
  async function visit(relative, inherited, rules, exclusions) {
    const dir = join(root, relative)
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    )
    const control = entries.find((e) => e.name === '.dwmeta.yaml')
    if (control && (!control.isFile() || (await lstat(join(dir, control.name))).size > 65536))
      throw Error('Expected a regular metadata file up to 64 KiB')
    const config = control ? readMetadata(await readFile(join(dir, control.name), 'utf8')) : {}
    for (const key of Object.keys(config))
      if (!['tags', 'fields', 'path_rules', 'ignore', 'description'].includes(key))
        throw Error('Unsupported metadata key ' + key)
    if (config.ignore && !Array.isArray(config.ignore)) throw Error('ignore must be a list')
    const base = merge(inherited, attributes(config))
    const ignores = [
      ...exclusions,
      ...(config.ignore ?? []).map((pattern) => posix.join(relative, atom(pattern)))
    ]
    const localRules = Array.isArray(config.path_rules)
      ? config.path_rules
      : Object.entries(config.path_rules ?? {}).map(([pattern, rule]) => ({ ...rule, pattern }))
    const activeRules = [
      ...rules,
      ...localRules.map((rule) => ({
        pattern: posix.join(relative, atom(rule.pattern ?? rule.path ?? rule.glob ?? rule.match)),
        values: attributes(rule)
      }))
    ]
    for (const entry of entries) {
      const path = posix.join(relative, entry.name)
      if (
        entry.name.startsWith('.') ||
        entry.isSymbolicLink() ||
        ignores.some((p) => matchesGlob(path, p) || matchesGlob(path + '/', p))
      )
        continue
      if (entry.isDirectory()) {
        await visit(path, base, activeRules, ignores)
        continue
      }
      if (!entry.isFile() || !supported.test(entry.name)) continue
      const file = join(root, path)
      const info = await lstat(file)
      if (!info.isFile()) throw Error('Unexpected file type ' + path)
      let meta = base
      for (const rule of activeRules) if (matchesGlob(path, rule.pattern)) meta = merge(meta, rule.values)
      if (/\.(md|markdown)$/i.test(entry.name)) meta = merge(meta, attributes(await markdownMetadata(file)))
      meta = merge(meta, flags)
      const prior = priorByPath.get(path)
      const unchanged = prior && prior.size === info.size && prior.mtime === info.mtimeMs &&
        prior.device_id === info.dev && prior.file_id === info.ino && /^[a-f0-9]{64}$/.test(prior.sha256 ?? '')
      let sha256 = unchanged ? prior.sha256 : null
      if (!unchanged) {
        const digest = createHash('sha256')
        for await (const chunk of createReadStream(file)) digest.update(chunk)
        sha256 = digest.digest('hex')
      }
      const hierarchy_path = directoryPath(mount + '/' + relative)
      const key = hierarchy_path + '/' + entry.name
      if (seen.has(key)) throw Error('Conflicting virtual path ' + key)
      seen.add(key)
      manifest.push({
        relative_path: path,
        file_name: entry.name,
        hierarchy_path,
        size: info.size,
        mtime: info.mtimeMs,
        device_id: info.dev,
        file_id: info.ino,
        sha256,
        resolved_tags: [...new Set(Object.values(meta.tags).flat())].sort(),
        resolved_fields: meta.fields,
        description: meta.description ?? null
      })
    }
  }
  await visit('', {}, [], [])
  return manifest
}
