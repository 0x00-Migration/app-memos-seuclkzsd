// The operations the system agent (and other agents) can call, declared in acde.config.jsonc under
// "actions" and answered here. Each one does through Memos' API, with the web client's own sign-in, what
// a person does through the pages; Memos' pages follow by themselves (the web client listens for
// changes).
//
// This module is loaded early (from boot.js), before the Memos server and web client are up: an action
// called right after the app opens waits for them instead of failing.
import { actions } from 'acde:actions'
import { fs } from 'acde:fs'
import { AppError, api, serverReady } from './api.js'
import { FOLDERS, attachBytes, createAdmin, createMemo, currentUser, listMemos, listTags, memoName, memoOut, profile, readUserFile, sampleImage, showTag, signIn, splitFile } from './memos.js'
import { mimeOf } from './picker.js'
import { featureActions } from './features.js'

const ok = (output) => ({ ok: true, output })
const fail = (code, message) => ({ error: { code, message } })

function handle(name, fn) {
  actions.handle(name, async (args, call) => {
    try {
      await serverReady()
      return ok(await fn(args && typeof args === 'object' ? args : {}, call || {}))
    } catch (e) {
      if (e instanceof AppError) return fail(e.code, e.message)
      if (e && e.name === 'AbortError') return fail('cancelled', 'cancelled')
      return fail('failed', String((e && e.message) || e))
    }
  })
}

export const str = (v, name, { required = true, max = 200, min = 0 } = {}) => {
  if (v === undefined || v === null || v === '') {
    if (required) throw new AppError('bad_argument', `${name} is required`)
    return ''
  }
  if (typeof v !== 'string' || v.length > max) throw new AppError('bad_argument', `${name} must be a string of at most ${max} characters`)
  if (v.trim().length < min) throw new AppError('bad_argument', `${name} must have at least ${min} characters`)
  return v.trim()
}
const int = (v, name, { min = 1, max = 200, def }) => {
  if (v === undefined || v === null) return def
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new AppError('bad_argument', `${name} must be a whole number from ${min} to ${max}`)
  return v
}
const VISIBILITY = { private: 'PRIVATE', protected: 'PROTECTED', public: 'PUBLIC' }
const visibility = (v) => {
  if (v === undefined || v === null || v === '') return 'PRIVATE'
  const out = VISIBILITY[String(v).toLowerCase()]
  if (!out) throw new AppError('bad_argument', 'visibility must be "private", "protected" or "public"')
  return out
}
const tagArg = (v, required) => str(v, 'tag', { required, max: 100 }).replace(/^#/, '')

/** the picture or file an action was told to attach: {name, bytes} or null */
async function fileArg(a) {
  if (a.file !== undefined && a.file !== null && a.file !== '') return readUserFile(str(a.file, 'file', { max: 1000 }))
  if (a.sampleImage === true) return sampleImage()
  if (a.sampleImage !== undefined && a.sampleImage !== false && a.sampleImage !== null) throw new AppError('bad_argument', 'sampleImage must be true or false')
  return null
}

// ------------------------------------------------------------------ account

handle('get_status', async () => {
  const p = await profile()
  const out = { memosVersion: p.version, needsSetup: !!p.needsSetup, signedIn: false }
  if (p.needsSetup) return { ...out, next: 'This is a new installation: call create_admin_account with a username and a password to make the administrator account (the first registration).' }
  const user = await currentUser()
  if (!user) return { ...out, next: 'Nobody is signed in: call sign_in with the username and password of an account.' }
  out.signedIn = true
  out.user = { username: user.username, role: String(user.role || '').toLowerCase() }
  const [tags, recent] = await Promise.all([listTags(), listMemos({ limit: 5 })])
  out.memoCount = tags.total
  out.tags = tags.tags.slice(0, 50)
  out.recentMemos = recent.map(memoOut)
  out.next = 'create_memo writes a memo (put #tags in its content; it can attach a picture at once); attach_image adds a picture to an existing memo; search_memos finds memos by tag and/or keyword; list_tags lists the tags.'
  return out
})

handle('create_admin_account', async (a) => {
  const username = str(a.username, 'username', { max: 32, min: 1 })
  if (!/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,30}[a-zA-Z0-9])?$/.test(username)) throw new AppError('bad_argument', 'username: letters, digits and hyphens only, at most 32 characters')
  const password = str(a.password, 'password', { max: 128, min: 1 })
  const user = await createAdmin(username, password)
  return { username: user.username, role: String(user.role || '').toLowerCase(), signedIn: true, note: 'The administrator account exists and is signed in; the window shows Memos in a moment.' }
})

handle('sign_in', async (a) => {
  const username = str(a.username, 'username', { max: 64 })
  const password = str(a.password, 'password', { max: 128 })
  const p = await profile()
  if (p.needsSetup) throw new AppError('needs_setup', 'This is a new installation without any account: call create_admin_account first.')
  const now = await currentUser()
  if (now && now.username === username) return { username, signedIn: true, note: 'This account is already signed in.' }
  if (now) throw new AppError('already_signed_in', `The account "${now.username}" is signed in in this window. Sign it out in the window first (the account menu at the bottom of the side bar, "Sign out").`)
  const user = await signIn(username, password)
  return { username: user.username, role: String(user.role || '').toLowerCase(), signedIn: true, note: 'Signed in; the window shows Memos in a moment.' }
})

// ------------------------------------------------------------------ memos

handle('create_memo', async (a) => {
  const content = str(a.content, 'content', { max: 20000, min: 1 })
  const vis = visibility(a.visibility)
  const file = await fileArg(a)
  let memo = await createMemo(content, vis)
  if (file) memo = await attachBytes(memo.name, file.name, file.bytes, mimeOf(file.name))
  return { ...memoOut(memo), note: `The memo is saved${file ? ` with ${file.name} attached` : ''} and is at the top of the list in the window.` }
})

handle('attach_image', async (a) => {
  const memo = memoName(a.memo)
  const file = await fileArg(a)
  if (!file) throw new AppError('bad_argument', 'say which picture: "file" names a file of the user (like "pictures/photo.png"; list_files shows them), or "sampleImage": true attaches the sample picture that comes with the app')
  const m = await attachBytes(memo, file.name, file.bytes, mimeOf(file.name))
  return { ...memoOut(m), note: `${file.name} is attached to the memo; the window shows it under the memo's text.` }
})

handle('list_files', async (a) => {
  const folder = str(a.folder, 'folder', { required: false, max: 1000 }) || 'pictures'
  const [root, path] = splitFile(folder)
  let entries
  try {
    entries = (await fs.list(root, path)).entries || []
  } catch (e) {
    if (e.code === 'ENOENT') throw new AppError('not_found', `there is no folder "${folder}"`)
    throw new AppError('failed', `"${folder}" could not be listed: ${e.message || e}`)
  }
  const base = path ? `${root}/${path}` : root
  const isDir = (e) => e.kind === 'directory' || e.kind === 'folder' || e.kind === 'dir'
  return {
    folder: base,
    folders: entries.filter(isDir).slice(0, 200).map((e) => `${base}/${e.name}`),
    files: entries.filter((e) => !isDir(e)).slice(0, 500).map((e) => ({ file: `${base}/${e.name}`, size: e.size, type: mimeOf(e.name) })),
    allFolders: FOLDERS,
  }
})

handle('search_memos', async (a) => {
  const tag = tagArg(a.tag, false)
  const keyword = str(a.keyword, 'keyword', { required: false, max: 200 })
  const limit = int(a.limit, 'limit', { min: 1, max: 100, def: 20 })
  const memos = await listMemos({ tag, keyword, limit })
  const shown = tag && !keyword ? await showTag(tag) : false
  return {
    tag: tag || null,
    keyword: keyword || null,
    count: memos.length,
    memos: memos.map(memoOut),
    note: shown ? `The window now shows the memos tagged #${tag}.` : 'These are the matching memos, newest first. (In the window the same is done with a tag in the side bar, or with the Search button.)',
  }
})

handle('list_tags', async () => listTags())

handle('update_memo', async (a) => {
  const memo = memoName(a.memo)
  const content = str(a.content, 'content', { max: 20000, min: 1 })
  const m = await api('PATCH', `/api/${memo}?updateMask=content`, { content })
  return { ...memoOut(m), note: 'The memo has its new text.' }
})

handle('delete_memo', async (a) => {
  const memo = memoName(a.memo)
  const m = await api('GET', `/api/${memo}`)
  await api('DELETE', `/api/${memo}`)
  return { deleted: memo, content: String(m.content || '').slice(0, 200) }
})

for (const [name, fn] of Object.entries(featureActions)) handle(name, fn)
