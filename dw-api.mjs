import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { link, mkdir, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { deriveHostSlug, deriveTokenEnvVar, normalizeOrigin } from './configure-datawork-mcp.mjs'

async function exchange(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(180000), redirect: 'error' })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data)
    throw Error(
      `HTTP ${response.status} ${data?.code ?? ''} ${data?.message ?? data?.error_description ?? ''}`
    )
  return data
}

// One-shot PKCE. No refresh token, bearer, code, or verifier is written to disk.
async function oauth(origin) {
  const verifier = randomBytes(40).toString('base64url')
  const state = randomBytes(24).toString('base64url')
  const resource = origin + '/v1/mcp'
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const redirect_uri = 'http://127.0.0.1:' + server.address().port + '/callback'
  async function post(path, data) {
    return exchange(origin + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data)
    })
  }
  let timeout
  try {
    const { client_id } = await post('/v1/oauth/register', {
      client_name: 'DataWork CLI',
      redirect_uris: [redirect_uri],
      grant_types: ['authorization_code']
    })
    const url = new URL('/oauth/authorize', origin)
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri,
      state,
      resource,
      scope: 'mcp:tools',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256'
    })
    const code = await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(Error('OAuth timed out')), 180000)
      server.on('request', (req, res) => {
        const callback = new URL(req.url, redirect_uri)
        if (callback.pathname !== '/callback' || callback.searchParams.get('state') !== state)
          return res.writeHead(400).end('Invalid OAuth callback')
        const value = callback.searchParams.get('code')
        res
          .writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' })
          .end('Return to your terminal.')
        if (value) resolve(value)
        else reject(Error('OAuth authorization failed'))
      })
      console.error('Open in your browser:', url.href)
    })
    const response = await post('/v1/oauth/token', {
      grant_type: 'authorization_code',
      client_id,
      code,
      redirect_uri,
      resource,
      code_verifier: verifier
    })
    return response.access_token
  } finally {
    clearTimeout(timeout)
    server.close()
    server.closeAllConnections()
  }
}

export async function dataworkClient({ profile, oauth: useOAuth }, env = process.env) {
  const key = profile && deriveTokenEnvVar(profile)
  const origin = normalizeOrigin(key ? env[key.replace(/TOKEN$/, 'ORIGIN')] : env.DATAWORK_ORIGIN)
  const allowInsecureHttp = String(env.DATAWORK_ALLOW_INSECURE_HTTP ?? '').trim().toLowerCase() === 'true'
  if (!origin.startsWith('https:') && !allowInsecureHttp && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname))
    throw Error('HTTPS required outside localhost (set DATAWORK_ALLOW_INSECURE_HTTP=true for trusted internal/demo HTTP hosts)')
  const token = useOAuth
    ? await oauth(origin)
    : key
      ? env[key]
      : env[env.DATAWORK_TOKEN_ENV_VAR || deriveTokenEnvVar(deriveHostSlug(origin))] ||
        env.DATAWORK_SYSTEM_TOKEN
  if (!/^dw_(sys|oat)_[\w-]{43}$/.test(token)) throw Error('Set a DataWork system token or use --oauth')
  async function send(path, data, { method = 'POST', headers = {} } = {}) {
    const multipart = data instanceof FormData
    const hasBody = data !== undefined
    return exchange(origin + '/v1/' + path, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        ...(hasBody && !multipart ? { 'content-type': 'application/json' } : {}),
        ...headers
      },
      ...(hasBody ? { body: multipart ? data : JSON.stringify(data) } : {})
    })
  }
  async function rpc(method, params) {
    const { error, result } = await send(
      'mcp',
      { jsonrpc: '2.0', id: randomUUID(), method, ...(params ? { params } : {}) },
      { headers: { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' } }
    )
    if (error) throw Error(`${method}: ${error.code ?? ''} ${error.message ?? 'Invalid response'}`)
    return result
  }
  async function tools() {
    return (await rpc('tools/list'))?.tools ?? []
  }
  async function toolRaw(name, args = {}) {
    const result = await rpc('tools/call', { name, arguments: args })
    if (result?.isError || !result?.structuredContent) {
      const detail = result?.structuredContent
      throw Error(`${name}: ${detail?.code ?? ''} ${detail?.message ?? 'Invalid response'}`)
    }
    return result
  }
  async function tool(name, args = {}) {
    return (await toolRaw(name, args)).structuredContent
  }
  async function download(path, output) {
    const response = await fetch(origin + '/v1/' + path, {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(180000),
      redirect: 'error'
    })
    if (!response.ok) throw Error('Download failed (' + response.status + ')')
    const expected = response.headers.get('x-rag-source-hash')
    if (!response.body || !/^[a-f0-9]{64}$/.test(expected)) throw Error('Missing source SHA-256')
    await mkdir(dirname(resolve(output)), { recursive: true })
    const temp = resolve(output) + '.' + randomUUID() + '.part'
    const hash = createHash('sha256')
    let bytes = 0
    const writer = createWriteStream(temp, { flags: 'wx', mode: 0o600 })
    try {
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          hash.update(chunk)
          bytes += chunk.length
          yield chunk
        }
      }, writer)
      const actual = hash.digest('hex')
      if (expected !== actual) throw Error('Source SHA-256 check failed')
      await link(temp, output)
      return { written: output, sha256: actual, bytes }
    } finally {
      await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error })
    }
  }
  async function get(path, opts = {}) {
    return send(path, undefined, { ...opts, method: 'GET' })
  }
  async function patch(path, data, opts = {}) {
    return send(path, data, { ...opts, method: 'PATCH' })
  }
  async function del(path, opts = {}) {
    return send(path, undefined, { ...opts, method: 'DELETE' })
  }
  async function downloadRaw(path, output) {
    const response = await fetch(origin + '/v1/' + path, {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(180000),
      redirect: 'error'
    })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      throw Error(`Download failed (${response.status}${detail?.code ? ' ' + detail.code : ''}${detail?.message ? ' ' + detail.message : ''})`)
    }
    if (!response.body) throw Error('Empty response body')
    await mkdir(dirname(resolve(output)), { recursive: true })
    const temp = resolve(output) + '.' + randomUUID() + '.part'
    const hash = createHash('sha256')
    let bytes = 0
    const writer = createWriteStream(temp, { flags: 'wx', mode: 0o600 })
    try {
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          hash.update(chunk)
          bytes += chunk.length
          yield chunk
        }
      }, writer)
      const actual = hash.digest('hex')
      await link(temp, output)
      return {
        written: output,
        content_type: response.headers.get('content-type') || 'application/octet-stream',
        sha256: actual,
        bytes
      }
    } finally {
      await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error })
    }
  }
  return { origin, send, get, patch, del, tools, tool, toolRaw, download, downloadRaw }
}
