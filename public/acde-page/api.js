// Shared helpers of the adapter's page scripts: talking to Memos' API with the web client's own sign-in.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export class AppError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export async function status() {
  try {
    return await (await fetch('/acde/status', { cache: 'no-store' })).json()
  } catch {
    return { state: 'starting' }
  }
}

/** Resolves when the Memos server answers; rejects when it cannot start. */
export async function serverReady(timeoutMs = 60000) {
  const t0 = Date.now()
  for (;;) {
    const s = await status()
    if (s.state === 'ready') return s
    if (s.state === 'stopped') throw new AppError('server_stopped', s.message || 'Memos did not start')
    if (Date.now() - t0 > timeoutMs) throw new AppError('server_starting', 'Memos is still starting; try again in a moment')
    await sleep(200)
  }
}

// Memos' web client keeps its short-lived access token in the page's storage under these names and tells
// its other windows about a new one on this channel; the adapter reads and renews the token the same
// way, so both always hold the same one.
const TOKEN_KEY = 'memos_access_token'
const EXPIRES_KEY = 'memos_token_expires_at'
const CHANNEL = 'memos_token_sync'

export function storeToken(token, expiresAt) {
  try {
    localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(EXPIRES_KEY, expiresAt)
    const ch = new BroadcastChannel(CHANNEL)
    ch.postMessage({ token, expiresAt })
    ch.close()
  } catch {}
}

export function forgetToken() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(EXPIRES_KEY)
  } catch {}
}

function storedToken() {
  try {
    const t = localStorage.getItem(TOKEN_KEY)
    const e = localStorage.getItem(EXPIRES_KEY)
    if (t && e && new Date(e).getTime() - Date.now() > 30_000) return t
  } catch {}
  return ''
}

let refreshing = null
async function refresh() {
  refreshing ||= (async () => {
    try {
      const r = await fetch('/memos.api.AuthService/RefreshToken', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', credentials: 'include' })
      const j = r.ok ? await r.json().catch(() => null) : null
      if (j && j.accessToken) {
        storeToken(j.accessToken, new Date(j.accessTokenExpireTime || Date.now() + 10 * 60 * 1000).toISOString())
        return j.accessToken
      }
    } catch {}
    return ''
  })().finally(() => (refreshing = null))
  return refreshing
}

/** The signed-in user's access token; '' when nobody is signed in. */
export async function token(force = false) {
  await serverReady()
  return (!force && storedToken()) || (await refresh())
}

const CODES = { 400: 'bad_argument', 401: 'not_signed_in', 403: 'not_allowed', 404: 'not_found', 409: 'already_exists', 413: 'too_large' }

/** One call of Memos' REST API as the signed-in user; resolves to the parsed JSON. */
export async function api(method, path, body, { anonymous = false } = {}) {
  await serverReady()
  for (let attempt = 0; ; attempt++) {
    const headers = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (!anonymous) {
      const t = await token(attempt > 0)
      if (!t) throw new AppError('not_signed_in', 'Nobody is signed in to Memos in this window. Call get_status to see what to do (sign_in, or create_admin_account on a new installation).')
      headers.authorization = `Bearer ${t}`
    }
    const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' })
    if (r.status === 401 && !anonymous && attempt === 0) continue
    const text = await r.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {}
    if (!r.ok) throw new AppError(CODES[r.status] || 'failed', (data && data.message) || `Memos answered ${r.status}`)
    return data
  }
}

/** Waits until fn() returns something truthy. */
export async function waitFor(fn, timeoutMs = 8000, stepMs = 100) {
  const t0 = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t0 > timeoutMs) return null
    await sleep(stepMs)
  }
}
