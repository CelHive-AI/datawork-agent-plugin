#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rename, rm, writeFile, mkdir, lstat, chmod, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, inflateRawSync } from 'node:zlib'

const ownDirectory = path.dirname(fileURLToPath(import.meta.url))
function statePath() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || tmpdir(), '.config'), 'datawork-agent', 'update-state.json')
}
const publicOrigin = 'https://github.com/CelHive-AI/datawork-agent-plugin/releases/latest/download'
function compare(a, b) {
  const split = v => {
    const [core, pre = ''] = String(v).split('-', 2)
    return { numbers: core.split('.').map(x => Number(x) || 0), pre: pre ? pre.split('.') : [] }
  }
  const x = split(a), y = split(b)
  for (let i = 0; i < 3; i++) if ((x.numbers[i] || 0) !== (y.numbers[i] || 0)) return (x.numbers[i] || 0) - (y.numbers[i] || 0)
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (x.pre[i] === undefined) return -1
    if (y.pre[i] === undefined) return 1
    if (x.pre[i] === y.pre[i]) continue
    const xn = /^\d+$/.test(x.pre[i]), yn = /^\d+$/.test(y.pre[i])
    if (xn && yn) return Number(x.pre[i]) - Number(y.pre[i])
    if (xn !== yn) return xn ? -1 : 1
    return x.pre[i].localeCompare(y.pre[i])
  }
  return 0
}
function parseZip(data) {
  let eocd = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw Error('Invalid ZIP')
  const count = data.readUInt16LE(eocd + 10), offset = data.readUInt32LE(eocd + 16)
  let at = offset
  const files = []
  for (let i = 0; i < count; i++) {
    if (data.readUInt32LE(at) !== 0x02014b50) throw Error('Invalid ZIP entry')
    const method = data.readUInt16LE(at + 10), crc = data.readUInt32LE(at + 16), compressed = data.readUInt32LE(at + 20), size = data.readUInt32LE(at + 24)
    const nl = data.readUInt16LE(at + 28), el = data.readUInt16LE(at + 30), cl = data.readUInt16LE(at + 32), attr = data.readUInt32LE(at + 38), local = data.readUInt32LE(at + 42)
    const name = data.toString('utf8', at + 46, at + 46 + nl)
    if (name.endsWith('/') || ((attr >>> 16) & 0o170000) === 0o120000) throw Error('Directories and links are forbidden')
    if (data.readUInt32LE(local) !== 0x04034b50) throw Error('Invalid ZIP local header')
    const lnl = data.readUInt16LE(local + 26), lel = data.readUInt16LE(local + 28), start = local + 30 + lnl + lel
    const packed = data.subarray(start, start + compressed)
    const content = method === 0 ? Buffer.from(packed) : method === 8 ? inflateRawSync(packed, { maxOutputLength: Math.min(size, 50_000_000) }) : null
    if (!content || content.length !== size || content.length > 50_000_000 || crc32(content) !== crc) throw Error('Invalid ZIP data or checksum')
    files.push([name, content])
    at += 46 + nl + el + cl
  }
  return files
}
function crc32(buf) {
  let crc = 0xffffffff
  for (const byte of buf) { crc ^= byte; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0) }
  return (crc ^ 0xffffffff) >>> 0
}
function parseTar(data) {
  const files = []
  for (let at = 0; at + 512 <= data.length && data[at] !== 0; ) {
    const header = data.subarray(at, at + 512), name = header.toString('utf8', 0, 100).replace(/\0.*$/, '')
    const recorded = parseInt(header.toString('ascii', 148, 156).replace(/\0.*$/, '').trim(), 8)
    const checksumHeader = Buffer.from(header)
    checksumHeader.fill(32, 148, 156)
    if (!Number.isFinite(recorded) || checksumHeader.reduce((sum, byte) => sum + byte, 0) !== recorded) throw Error('Invalid TAR header checksum')
    const type = String.fromCharCode(header[156] || 48), size = parseInt(header.toString('ascii', 124, 136).replace(/\0.*$/, '').trim(), 8)
    if (type !== '0' && type !== '\0') throw Error('Only regular TAR files are accepted')
    if (!Number.isFinite(size) || size > 50_000_000) throw Error('Invalid TAR file size')
    const start = at + 512
    files.push([name, data.subarray(start, start + size)])
    at = start + Math.ceil(size / 512) * 512
  }
  return files
}
function safeRelative(name) {
  return name && !name.includes('\\') && !name.startsWith('/') && !/^[a-z]:/i.test(name) &&
    name.split('/').every(part => part && part !== '.' && part !== '..')
}
function validateBundle(bytes, format, expected, version) {
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('SHA-256 mismatch')
  const files = format === 'zip' ? parseZip(bytes) : parseTar(gunzipSync(bytes, { maxOutputLength: 100_000_000 }))
  const seen = new Set()
  for (const [name] of files) {
    if (!safeRelative(name) || seen.has(name)) throw Error('Unsafe or duplicate archive path')
    seen.add(name)
  }
  for (const name of ['plugin.json', 'mcp.json', 'configure-datawork-mcp.mjs']) if (!seen.has(name)) throw Error('Required file missing: ' + name)
  for (const name of ['datawork-auth-setup', 'datawork-upload-ingest', 'datawork-knowledge', 'datawork-file-search'])
    if (!seen.has('skills/' + name + '/SKILL.md')) throw Error('Required Skill missing: ' + name)
  const manifest = JSON.parse(files.find(([name]) => name === 'plugin.json')[1].toString('utf8'))
  if (manifest.name !== 'datawork-agent' || manifest.version !== version) throw Error('Plugin manifest version mismatch')
  return files
}
async function install(files, target) {
  const parent = path.dirname(target)
  await mkdir(parent, { recursive: true })
  const current = await lstat(target).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error))
  if (current && (!current.isDirectory() || current.isSymbolicLink())) throw Error('Plugin target must be a real directory')
  const localConfig = path.join(target, 'mcp.json')
  const configStat = current ? await lstat(localConfig).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error)) : null
  if (configStat && (!configStat.isFile() || configStat.isSymbolicLink())) throw Error('Existing mcp.json must be a regular file')
  const temp = await mkdtemp(path.join(parent, '.datawork-plugin-stage-'))
  const stage = path.join(temp, 'next'), backup = target + '.datawork-backup'
  let moved = false
  try {
    await mkdir(stage)
    for (const [name, contents] of files) {
      const file = path.join(stage, ...name.split('/'))
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, contents, { mode: name.endsWith('.sh') || name.endsWith('.mjs') ? 0o755 : 0o644, flag: 'wx' })
      if (name.endsWith('.sh') || name.endsWith('.mjs')) await chmod(file, 0o755)
    }
    if (configStat) await copyFile(localConfig, path.join(stage, 'mcp.json'))
    await rm(backup, { recursive: true, force: true })
    if (current) {
      await rename(target, backup)
      moved = true
    }
    await rename(stage, target)
    return { backup }
  } catch (error) {
    if (moved) {
      await rm(target, { recursive: true, force: true })
      await rename(backup, target).catch(() => {})
    }
    throw error
  } finally { await rm(temp, { recursive: true, force: true }) }
}
async function readState() { try { return JSON.parse(await readFile(statePath(), 'utf8')) } catch { return {} } }
async function saveState(state) {
  const file = statePath()
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await writeFile(file, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
  await chmod(file, 0o600)
}
async function getManifest(origin) {
  const url = new URL('/v1/plugins/datawork-agent/manifest', origin)
  const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' })
  if (!response.ok) throw Error('Instance manifest unavailable (' + response.status + ')')
  return response.json()
}
export async function updatePlugin(argv = process.argv.slice(2)) {
  const has = flag => argv.includes(flag)
  const arg = (flag, fallback) => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : fallback }
  const source = arg('--source', 'auto'), origin = arg('--origin', process.env.DATAWORK_ORIGIN)
  if (!['auto', 'instance', 'public'].includes(source)) throw Error('Invalid source')
  const target = path.resolve(arg('--target', ownDirectory))
  const state = await readState()
  if (has('--rollback')) {
    const backup = target + '.datawork-backup'
    const status = await lstat(backup).catch(() => null)
    if (!status?.isDirectory()) throw Error('No plugin backup is available')
    const displaced = target + '.datawork-rollback-temp'
    await rm(displaced, { recursive: true, force: true })
    await rename(target, displaced)
    await rename(backup, target)
    await rm(displaced, { recursive: true, force: true })
    return { ok: true, action: 'rollback' }
  }
  if (!origin && source !== 'public') throw Error('Set DATAWORK_ORIGIN or use --source public')
  let manifest, selectedOrigin
  if (source !== 'public') {
    try {
      manifest = await getManifest(origin)
      selectedOrigin = new URL(origin).origin
    } catch (error) {
      throw Error('Instance manifest unavailable. Use --source public only when this instance is declared public or hybrid.', { cause: error })
    }
  } else {
    selectedOrigin = publicOrigin
    const response = await fetch(new URL('manifest.json', selectedOrigin + '/'), { signal: AbortSignal.timeout(2000), redirect: 'follow' })
    if (!response.ok) throw Error('Public manifest unavailable')
    manifest = await response.json()
  }
  if (manifest.name !== 'datawork-agent' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(manifest.latest_version) || !manifest.hashes) throw Error('Invalid plugin manifest')
  let current = '0.0.0'
  try { current = JSON.parse(await readFile(path.join(target, 'plugin.json'), 'utf8')).version } catch {}
  const result = { ok: true, current_version: current, target_version: manifest.latest_version,
    min_supported_version: manifest.min_supported_version, urgency: manifest.urgency, changelog_summary: manifest.changelog_summary,
    source: selectedOrigin }
  if (has('--changelog')) return { ...result, changelog: manifest.changelog }
  if (compare(current, manifest.min_supported_version) < 0) result.compatibility = 'below-minimum'
  else result.compatibility = compare(current, manifest.latest_version) >= 0 ? 'current' : 'update-available'
  if (has('--skip-version') || has('--later')) {
    const key = has('--skip-version') ? 'skipped_version' : 'remind_after'
    state[key] = has('--skip-version') ? manifest.latest_version : new Date(Date.now() + 86400000).toISOString()
    await saveState(state)
    return { ...result, decision: key }
  }
  if (!has('--update') && state.skipped_version === manifest.latest_version)
    return { ...result, action: 'skipped' }
  if (!has('--update') && state.remind_after && Date.parse(state.remind_after) > Date.now())
    return { ...result, action: 'remind-later', remind_after: state.remind_after }
  if (has('--check-update') || !has('--update')) return result
  if (!has('--yes') && !has('--dry-run')) throw Error('Updates require explicit confirmation. Review the summary, then run --update --yes.')
  if (result.urgency === 'required' || result.compatibility === 'below-minimum')
    result.compatibility_warning = 'This plugin version is required for compatibility with the connected instance.'
  if (compare(current, manifest.latest_version) >= 0) return { ...result, action: 'already-current' }
  const format = arg('--format', 'tar.gz')
  if (!['tar.gz', 'zip'].includes(format)) throw Error('Invalid package format')
  if (!/^[a-f0-9]{64}$/.test(manifest.hashes[format] ?? '')) throw Error('Manifest archive hash is invalid')
  const bundleUrl = selectedOrigin === publicOrigin
    ? new URL('datawork-agent.' + format, selectedOrigin + '/')
    : new URL('/v1/plugins/datawork-agent/bundle?format=' + format, selectedOrigin)
  const response = await fetch(bundleUrl, { signal: AbortSignal.timeout(30000), redirect: selectedOrigin === publicOrigin ? 'follow' : 'error' })
  if (!response.ok) throw Error('Plugin bundle unavailable')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > 100_000_000) throw Error('Plugin bundle exceeds size limit')
  const files = validateBundle(bytes, format, manifest.hashes[format], manifest.latest_version)
  if (has('--dry-run')) return { ...result, action: 'validated', file_count: files.length, bytes: bytes.length }
  const installed = await install(files, target)
  await saveState({ last_version: manifest.latest_version, installed_at: new Date().toISOString() })
  return { ...result, action: 'updated', backup: installed.backup }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  updatePlugin().then(value => console.log(JSON.stringify(value, null, 2))).catch(error => { console.error(error.message); process.exitCode = 1 })
}
