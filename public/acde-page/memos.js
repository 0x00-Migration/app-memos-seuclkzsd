// What the adapter does with Memos' data: memos, tags, attachments, accounts. Used by the actions and by
// the added features.
import { fs } from 'acde:fs'
import { AppError, api, forgetToken, sleep, storeToken, token, waitFor } from './api.js'
import { mimeOf } from './picker.js'

export const FOLDERS = ['pictures', 'documents', 'downloads', 'desktop']

/** 'memos/abc' for 'abc' or 'memos/abc' */
export function memoName(v) {
  const s = String(v || '').trim()
  const id = s.startsWith('memos/') ? s.slice(6) : s
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new AppError('bad_argument', 'memo must be the id of a memo, as create_memo and search_memos return it (like "memos/AbCd1234")')
  return `memos/${id}`
}

export function memoOut(m) {
  return {
    memo: m.name,
    content: m.content,
    tags: m.tags || [],
    visibility: String(m.visibility || '').toLowerCase(),
    pinned: !!m.pinned,
    attachments: (m.attachments || []).map((a) => ({ attachment: a.name, filename: a.filename, type: a.type, size: Number(a.size || 0) })),
    createTime: m.createTime,
    updateTime: m.updateTime,
  }
}

export async function profile() {
  return api('GET', '/api/instance/profile', undefined, { anonymous: true })
}

/** The signed-in user ({name: 'users/x', username, role, ...}) or null. */
export async function currentUser() {
  if (!(await token())) return null
  try {
    const r = await api('GET', '/api/auth/me')
    return r.user || r
  } catch (e) {
    if (e.code === 'not_signed_in') return null
    throw e
  }
}

const cel = (s) => JSON.stringify(String(s))

/** Memos of the signed-in user (top-level, not archived), newest first; tag and keyword narrow them. */
export async function listMemos({ tag = '', keyword = '', limit = 20, all = false } = {}) {
  const user = await currentUser()
  if (!user) throw new AppError('not_signed_in', 'Nobody is signed in to Memos in this window. Call get_status to see what to do.')
  const terms = [`creator == ${cel(user.name)}`, 'parent == null']
  if (tag) terms.push(`tags.exists(t, t == ${cel(tag)})`)
  if (keyword) terms.push(`content.contains(${cel(keyword)})`)
  const out = []
  let pageToken = ''
  do {
    const q = new URLSearchParams({ pageSize: String(all ? 200 : Math.min(limit, 200)), filter: terms.join(' && '), orderBy: 'create_time desc' })
    if (pageToken) q.set('pageToken', pageToken)
    const r = await api('GET', `/api/memos?${q}`)
    out.push(...(r.memos || []))
    pageToken = r.nextPageToken || ''
  } while (all && pageToken && out.length < 20000)
  return all ? out : out.slice(0, limit)
}

/** [{tag, memos}] of the signed-in user, most used first */
export async function listTags() {
  const user = await currentUser()
  if (!user) throw new AppError('not_signed_in', 'Nobody is signed in to Memos in this window. Call get_status to see what to do.')
  const r = await api('GET', `/api/${user.name}:getStats`)
  return { total: r.totalMemoCount || 0, tags: Object.entries(r.tagCounts || {}).map(([tag, memos]) => ({ tag, memos })).sort((a, b) => b.memos - a.memos || a.tag.localeCompare(b.tag)) }
}

export async function createMemo(content, visibility = 'PRIVATE') {
  return api('POST', '/api/memos', { content, visibility })
}

function base64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Uploads bytes as an attachment and links it to the memo; resolves to the memo afterwards. */
export async function attachBytes(memo, filename, bytes, type) {
  if (bytes.length > 30 * 1024 * 1024) throw new AppError('too_large', `${filename} is larger than 30 MB`)
  const m = await api('GET', `/api/${memo}`)
  const a = await api('POST', '/api/attachments', { filename, type: type || mimeOf(filename), content: base64(bytes) })
  await api('PATCH', `/api/${memo}/attachments`, { attachments: [...(m.attachments || []).map((x) => ({ name: x.name })), { name: a.name }] })
  return api('GET', `/api/${memo}`)
}

/** 'pictures/trip/a.png' -> ['pictures', 'trip/a.png'] */
export function splitFile(file) {
  const s = String(file || '').trim().replace(/^\/+/, '')
  const i = s.indexOf('/')
  const root = (i < 0 ? s : s.slice(0, i)).toLowerCase()
  const path = i < 0 ? '' : s.slice(i + 1)
  if (!FOLDERS.includes(root)) throw new AppError('bad_argument', `a file is named by its folder and its path inside it, like "pictures/photo.png"; the folders are ${FOLDERS.join(', ')}. list_files shows what is there.`)
  if (path.split('/').some((p) => p === '..')) throw new AppError('bad_argument', 'the path must stay inside the folder')
  return [root, path]
}

export async function readUserFile(file) {
  const [root, path] = splitFile(file)
  if (!path) throw new AppError('bad_argument', `"${file}" is a folder; name a file in it (list_files shows them)`)
  try {
    const r = await fs.readBytes(root, path)
    return { name: path.split('/').pop(), bytes: r.data }
  } catch (e) {
    if (e.code === 'ENOENT') throw new AppError('not_found', `there is no file "${file}"; list_files shows what is there`)
    throw new AppError('failed', `"${file}" could not be read: ${e.message || e}`)
  }
}

export async function sampleImage() {
  const r = await fetch('/acde-page/sample.png')
  if (!r.ok) throw new AppError('failed', 'the sample picture is missing from the app')
  return { name: 'sample.png', bytes: new Uint8Array(await r.arrayBuffer()) }
}

// ------------------------------------------------------------------ accounts

async function signInCall(username, password) {
  // the Connect endpoint, as the web client uses it: its answer sets the refresh cookie of this page
  const r = await fetch('/memos.api.AuthService/SignIn', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ passwordCredentials: { username, password } }),
  })
  const j = await r.json().catch(() => null)
  if (!r.ok || !j || !j.accessToken) throw new AppError('sign_in_failed', (j && j.message) || 'the username or the password is wrong')
  storeToken(j.accessToken, new Date(j.accessTokenExpireTime || Date.now() + 10 * 60 * 1000).toISOString())
  return j.user
}

/** Signs in and makes the window show the signed-in pages. */
export async function signIn(username, password) {
  const user = await signInCall(username, password)
  showSignedIn()
  return user
}

/** Creates the first account of a new installation (the administrator) and signs it in. */
export async function createAdmin(username, password) {
  const p = await profile()
  if (!p.needsSetup) throw new AppError('already_set_up', 'This Memos already has its administrator account. Use sign_in.')
  await api('POST', '/api/users', { username, password }, { anonymous: true })
  const user = await signInCall(username, password)
  showSignedIn()
  return user
}

// The web client reads who is signed in when it starts. After a sign-in made here it is started again
// (a moment after the action has answered), so that the window shows the signed-in pages.
function showSignedIn() {
  setTimeout(() => location.replace('/'), 400)
}

export async function signOut() {
  try {
    await fetch('/memos.api.AuthService/SignOut', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: '{}' })
  } catch {}
  forgetToken()
  setTimeout(() => location.replace('/auth'), 400)
}

// ------------------------------------------------------------------ the window

/** Shows the memos with a tag in the window, by pressing the tag in Memos' own side bar. */
export async function showTag(tag) {
  try {
    if (location.pathname !== '/') {
      history.pushState(null, '', '/')
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
      await sleep(300)
    }
    for (const b of document.querySelectorAll('button[aria-label="Remove filter"], button[aria-label="移除筛选"]')) b.click()
    const find = () => [...document.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label').startsWith(`#${tag},`))
    const b = await waitFor(find, 2500)
    if (!b) return false
    b.click()
    return true
  } catch {
    return false
  }
}
