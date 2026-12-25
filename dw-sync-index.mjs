import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const INDEX_VERSION = 1

export async function syncRootId(directory, localPath, { adopt = false, create = true } = {}) {
  const path = join(directory, 'root.json')
  try {
    const record = JSON.parse(await readFile(path, 'utf8'))
    if (record.schema_version !== INDEX_VERSION || !/^[a-f\d-]{36}$/i.test(record.root_id))
      throw Error('Invalid sync root index. Move it aside and reinitialize the directory sync.')
    if (record.local_path && record.local_path !== localPath) {
      if (!adopt)
        throw Error('The sync folder moved or was copied. Review the root binding, then retry with --adopt-root to attach this location.')
      if (create) await writeSyncIndex(directory, 'root.json', { ...record, local_path: localPath, adopted_at: new Date().toISOString() })
    }
    return record.root_id
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  if (!create) {
    const hex = createHash('sha256').update(localPath).digest('hex').slice(0, 32).split('')
    hex[12] = '5'
    hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16)
    const value = hex.join('')
    return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
  }

  const record = { schema_version: INDEX_VERSION, root_id: randomUUID(), local_path: localPath, created_at: new Date().toISOString() }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = join(directory, '.' + randomUUID() + '.tmp')
  await writeFile(temporary, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  try {
    await link(temporary, path)
    await unlink(temporary)
    return record.root_id
  } catch (error) {
    await unlink(temporary).catch(() => {})
    const existing = JSON.parse(await readFile(path, 'utf8'))
    if (existing.schema_version !== INDEX_VERSION || !/^[a-f\d-]{36}$/i.test(existing.root_id)) throw error
    if (existing.local_path !== localPath && !adopt)
      throw Error('The sync folder moved or was copied. Review the root binding, then retry with --adopt-root to attach this location.')
    return existing.root_id
  }
}

export async function writeSyncIndex(directory, name, record) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const destination = join(directory, name)
  const temporary = join(directory, '.' + randomUUID() + '.tmp')
  await writeFile(temporary, JSON.stringify({ schema_version: INDEX_VERSION, ...record }, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600
  })
  await rename(temporary, destination)
}

export function bindManifestResources(manifest, priorItems, rootId, confirmedRenames = []) {
  const priorByPath = new Map(priorItems.map((item) => [item.relative_path, item]))
  const nextPaths = new Set(manifest.map((item) => item.relative_path))
  const missingPrior = priorItems.filter((item) => !nextPaths.has(item.relative_path))
  const newItems = manifest.filter((item) => !priorByPath.has(item.relative_path))
  const oldByInode = new Map()
  const newByInode = new Map()
  for (const item of missingPrior) {
    if (!item.sha256) continue
    if (item.device_id != null && Number(item.file_id) > 0) {
      const key = `${item.device_id}:${item.file_id}`
      oldByInode.set(key, [...(oldByInode.get(key) ?? []), item])
    }
  }
  for (const item of newItems) {
    if (item.device_id != null && Number(item.file_id) > 0) {
      const key = `${item.device_id}:${item.file_id}`
      newByInode.set(key, [...(newByInode.get(key) ?? []), item])
    }
  }

  const resourceIds = new Map()
  const movedFrom = new Map()
  const review = new Map()
  const matchedOldPaths = new Set()
  const matchedNewPaths = new Set()
  for (const value of confirmedRenames) {
    const separator = value.indexOf('=>')
    if (separator < 1 || separator === value.length - 2) throw Error('Use --confirm-rename "old/path=>new/path"')
    const oldPath = value.slice(0, separator)
    const newPath = value.slice(separator + 2)
    const old = priorItems.find((item) => item.relative_path === oldPath)
    const next = manifest.find((item) => item.relative_path === newPath)
    if (!old || !next || nextPaths.has(oldPath) || priorItems.some((item) => item.relative_path === newPath))
      throw Error('Confirmed rename must select one missing prior path and one new current path')
    if (matchedOldPaths.has(oldPath) || matchedNewPaths.has(newPath)) throw Error('A file path can appear in only one confirmed rename')
    resourceIds.set(newPath, old.resource_id ?? randomUUID())
    movedFrom.set(newPath, oldPath)
    matchedOldPaths.add(oldPath)
    matchedNewPaths.add(newPath)
  }
  for (const [inode, candidates] of newByInode) {
    const old = oldByInode.get(inode) ?? []
    if (old.length === 1 && candidates.length === 1 && old[0].sha256 === candidates[0].sha256 &&
        !matchedOldPaths.has(old[0].relative_path) && !matchedNewPaths.has(candidates[0].relative_path)) {
      resourceIds.set(candidates[0].relative_path, old[0].resource_id ?? randomUUID())
      movedFrom.set(candidates[0].relative_path, old[0].relative_path)
      matchedOldPaths.add(old[0].relative_path)
    }
  }
  const unpairedOld = missingPrior.filter((item) => !matchedOldPaths.has(item.relative_path))
  const unpairedNew = newItems.filter((item) => !matchedNewPaths.has(item.relative_path) && !resourceIds.has(item.relative_path) && !review.has(item.relative_path))
  for (const candidate of unpairedNew) {
    if (priorItems.some((item) => item.sha256 === candidate.sha256))
      review.set(candidate.relative_path, 'possible_duplicate_or_ambiguous_move')
  }
  if (unpairedOld.length && unpairedNew.length) {
    for (const candidate of unpairedNew) {
      if (!review.has(candidate.relative_path))
        review.set(candidate.relative_path, 'possible_rename_with_content_change')
    }
  }

  const items = manifest.map((item) => {
    const prior = priorByPath.get(item.relative_path)
    const resourceId = prior?.resource_id ?? resourceIds.get(item.relative_path) ?? randomUUID()
    const previousPath = movedFrom.get(item.relative_path)
    const previousItem = previousPath ? priorItems.find((candidate) => candidate.relative_path === previousPath) : null
    return {
      ...item,
      resource_id: resourceId,
      external_resource_id: `dw-local:${rootId}:${resourceId}`,
      ...(previousItem ? {
        previous_relative_path: previousItem.relative_path,
        previous_hierarchy_path: previousItem.hierarchy_path,
        previous_file_name: previousItem.file_name
      } : prior?.previous_hierarchy_path ? {
        previous_relative_path: prior.previous_relative_path,
        previous_hierarchy_path: prior.previous_hierarchy_path,
        previous_file_name: prior.previous_file_name
      } : {}),
      ...(review.has(item.relative_path) ? { identity_review: review.get(item.relative_path) } : {})
    }
  })
  return items
}

export async function withSyncLock(directory, callback) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, 'sync.lock')
  let handle
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      handle = await open(path, 'wx', 0o600)
      await handle.writeFile(JSON.stringify({ pid: process.pid, created_at: new Date().toISOString() }))
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const info = await readFile(path, 'utf8').then(JSON.parse).catch(() => null)
      if (info?.pid) {
        try {
          process.kill(info.pid, 0)
          throw Error('Another sync is using this folder. Wait for it to finish before retrying.')
        } catch (processError) {
          if (processError.code !== 'ESRCH') throw processError
        }
        await unlink(path).catch(() => {})
        continue
      }
      const lockStat = await stat(path).catch(() => null)
      if (lockStat && Date.now() - lockStat.mtimeMs > 24 * 60 * 60 * 1000) {
        await unlink(path).catch(() => {})
        continue
      }
      throw Error('Sync lock exists but its owner cannot be verified. Inspect and remove sync.lock if no sync is running.')
    }
  }
  if (!handle) throw Error('Could not acquire sync lock')
  try {
    return await callback()
  } finally {
    await handle.close()
    await unlink(path).catch(() => {})
  }
}
