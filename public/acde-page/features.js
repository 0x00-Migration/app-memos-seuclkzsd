// The features this app adds to Memos (README, "新功能"). Each has an entry in the "Dopame 扩展功能"
// dialog (panel.js) and an action for the system agent (declared in acde.config.jsonc).
//
//   1. review      a few memos picked at random, and the memos written on this day in earlier years
//   2. to-dos      the task-list items (- [ ] ...) of all memos in one list, to tick off in place
//   3. import      text and Markdown files of the user's folders become memos
//   4. backup      the database and the attachment files are written to Documents/Memos as one archive
import { fs } from 'acde:fs'
import { AppError, api, serverReady, token } from './api.js'
import { createMemo, listMemos, memoName, memoOut, splitFile } from './memos.js'

const pad = (n) => String(n).padStart(2, '0')

// ------------------------------------------------------------------ 1. review

/** {random: [...], onThisDay: [...]} */
export async function review({ count = 3, tag = '' } = {}) {
  const all = await listMemos({ tag, all: true })
  const now = new Date()
  const onThisDay = all.filter((m) => {
    const d = new Date(m.createTime)
    return d.getMonth() === now.getMonth() && d.getDate() === now.getDate() && d.getFullYear() < now.getFullYear()
  })
  const pool = all.slice()
  const random = []
  while (random.length < count && pool.length) random.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
  return { total: all.length, random: random.map(memoOut), onThisDay: onThisDay.map(memoOut) }
}

// ------------------------------------------------------------------ 2. to-dos

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/

/** the task-list items of the user's memos: [{memo, line, text, done, memoTime}] */
export async function todos({ includeDone = false } = {}) {
  const all = await listMemos({ all: true })
  const out = []
  for (const m of all) {
    const lines = String(m.content || '').split('\n')
    lines.forEach((l, i) => {
      const t = TASK.exec(l)
      if (!t) return
      const done = t[2] !== ' '
      if (done && !includeDone) return
      out.push({ memo: m.name, line: i + 1, text: t[4].trim(), done, memoTime: m.createTime })
    })
  }
  return out
}

/** Ticks (or unticks) one task-list item; the memo's text is rewritten with that one mark changed. */
export async function setTodo(memo, { line, text, done = true }) {
  const name = memoName(memo)
  const m = await api('GET', `/api/${name}`)
  const lines = String(m.content || '').split('\n')
  let at = -1
  if (Number.isInteger(line) && line >= 1 && line <= lines.length && TASK.test(lines[line - 1]) && (!text || TASK.exec(lines[line - 1])[4].trim() === text.trim())) at = line - 1
  if (at < 0 && text) at = lines.findIndex((l) => TASK.test(l) && TASK.exec(l)[4].trim() === text.trim())
  if (at < 0) throw new AppError('not_found', 'this memo has no such to-do item; list_todos shows the items with their memo and line')
  const t = TASK.exec(lines[at])
  lines[at] = `${t[1]}${done ? 'x' : ' '}${t[3]}${t[4]}`
  const updated = await api('PATCH', `/api/${name}?updateMask=content`, { content: lines.join('\n') })
  return { memo: name, line: at + 1, text: t[4].trim(), done, content: updated.content }
}

// ------------------------------------------------------------------ 3. import text files

const TEXT_FILE = /\.(md|markdown|txt)$/i
export const IMPORT_ACCEPT = '.md,.markdown,.txt'
// Memos refuses a memo whose text is longer than its content limit (8192 bytes unless changed in its
// settings); a longer file is cut into several memos at paragraph ends
const PIECE_BYTES = 7000

function pieces(text) {
  const enc = new TextEncoder()
  if (enc.encode(text).length <= PIECE_BYTES) return [text]
  const out = []
  let cur = ''
  const push = () => {
    if (cur.trim()) out.push(cur.trim())
    cur = ''
  }
  for (const para of text.split(/\n{2,}/)) {
    if (enc.encode(cur + '\n\n' + para).length > PIECE_BYTES) push()
    if (enc.encode(para).length > PIECE_BYTES) {
      // one very long paragraph: cut by characters
      let rest = para
      while (enc.encode(rest).length > PIECE_BYTES) {
        let n = Math.min(rest.length, PIECE_BYTES)
        while (enc.encode(rest.slice(0, n)).length > PIECE_BYTES) n = Math.floor(n * 0.9)
        out.push(rest.slice(0, n))
        rest = rest.slice(n)
      }
      cur = rest
    } else cur = cur ? cur + '\n\n' + para : para
  }
  push()
  return out
}

/** Makes memos of text files. files: ['documents/notes/a.md', ...]; resolves to what was made of each. */
export async function importTextFiles(files, { tag = '' } = {}) {
  if (!(await token())) throw new AppError('not_signed_in', 'Nobody is signed in to Memos in this window.')
  const results = []
  for (const file of files) {
    try {
      const [root, path] = splitFile(file)
      if (!TEXT_FILE.test(path)) throw new AppError('bad_argument', 'only .md, .markdown and .txt files are imported')
      let text
      try {
        text = (await fs.readText(root, path)).text
      } catch (e) {
        throw new AppError(e.code === 'ENOENT' ? 'not_found' : 'failed', e.code === 'ENOENT' ? 'no such file' : e.code === 'EILSEQ' ? 'the file is not UTF-8 text' : String(e.message || e))
      }
      if (!text.trim()) throw new AppError('bad_argument', 'the file is empty')
      const parts = pieces(text.replace(/\r\n/g, '\n'))
      const made = []
      for (let i = 0; i < parts.length; i++) {
        let content = parts[i]
        if (tag) content += `\n\n#${tag}`
        made.push((await createMemo(content, 'PRIVATE')).name)
      }
      results.push({ file, ok: true, memos: made })
    } catch (e) {
      results.push({ file, ok: false, error: String(e.message || e) })
    }
  }
  return results
}

// ------------------------------------------------------------------ 4. backup

export const BACKUP_DIR = 'Memos'

/** Writes a backup (a tar archive: the database and the attachment files) into Documents/Memos; resolves to where and how much. */
export async function backup() {
  await serverReady()
  const r = await fetch('/acde/backup', { method: 'POST' })
  if (!r.ok) {
    const j = await r.json().catch(() => null)
    throw new AppError((j && j.error) || 'backup_failed', (j && j.message) || `the backup failed (${r.status})`)
  }
  const expected = Number(r.headers.get('content-length') || 0)
  const d = new Date()
  const name = `memos-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.tar`
  const path = `${BACKUP_DIR}/${name}`
  // written piece by piece, so that a large archive is never held in memory as a whole
  let w
  try {
    w = await fs.openWrite('documents', path, { mkdirs: true, create: 'new' })
  } catch (e) {
    throw new AppError('write_failed', `the backup could not be created in the Documents folder: ${e.message || e}`)
  }
  let written = 0
  try {
    const STEP = 4 * 1024 * 1024
    let first = true
    const put = async (bytes) => {
      if (first) {
        first = false
        // the archive starts with the entry of the database
        if (new TextDecoder().decode(bytes.subarray(0, 13)) !== 'memos_prod.db') throw new AppError('backup_failed', 'the backup is not the expected archive')
      }
      for (let off = 0; off < bytes.length; off += STEP) {
        const piece = bytes.subarray(off, Math.min(off + STEP, bytes.length))
        await fs.writeChunk(w.id, written, piece)
        written += piece.length
      }
    }
    if (r.body && typeof r.body.getReader === 'function') {
      const reader = r.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value && value.length) await put(value)
      }
    } else await put(new Uint8Array(await r.arrayBuffer()))
    if (!written || (expected && written !== expected)) throw new AppError('backup_failed', `the backup arrived incomplete (${written} of ${expected} bytes)`)
    await fs.commitWrite(w.id)
  } catch (e) {
    await fs.abortWrite(w.id).catch(() => {})
    if (e instanceof AppError) throw e
    throw new AppError('write_failed', `the backup could not be written to the Documents folder: ${e.message || e}`)
  }
  return {
    file: `documents/${path}`, folder: '文档/Memos', name, bytes: written,
    memos: Number(r.headers.get('x-memos-count') || 0), attachments: Number(r.headers.get('x-attachment-count') || 0), attachmentFiles: Number(r.headers.get('x-file-count') || 0),
  }
}

/** the backups in Documents/Memos, newest first */
export async function listBackups() {
  try {
    const { entries } = await fs.list('documents', BACKUP_DIR)
    return (entries || []).filter((e) => /^memos-backup-.*\.tar$/.test(e.name)).map((e) => ({ file: `documents/${BACKUP_DIR}/${e.name}`, name: e.name, bytes: e.size, modifiedMs: e.modifiedMs })).sort((a, b) => b.name.localeCompare(a.name))
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw new AppError('failed', `the Documents folder could not be read: ${e.message || e}`)
  }
}

// ------------------------------------------------------------------ actions

const strArg = (v, name, max = 200) => {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v !== 'string' || v.length > max) throw new AppError('bad_argument', `${name} must be a string of at most ${max} characters`)
  return v.trim()
}

export const featureActions = {
  review_memos: async (a) => {
    const count = a.count === undefined || a.count === null ? 3 : a.count
    if (!Number.isInteger(count) || count < 1 || count > 20) throw new AppError('bad_argument', 'count must be a whole number from 1 to 20')
    const r = await review({ count, tag: strArg(a.tag, 'tag').replace(/^#/, '') })
    return { ...r, note: r.total ? 'random: memos picked at random to read again. onThisDay: memos written on this day of an earlier year (often none).' : 'There are no memos yet.' }
  },
  list_todos: async (a) => {
    if (a.includeDone !== undefined && typeof a.includeDone !== 'boolean') throw new AppError('bad_argument', 'includeDone must be true or false')
    const items = await todos({ includeDone: a.includeDone === true })
    return { count: items.length, open: items.filter((t) => !t.done).length, todos: items, note: 'Each item is a task-list line ("- [ ] text") of a memo. complete_todo ticks one off, by memo and line.' }
  },
  complete_todo: async (a) => {
    if (a.line !== undefined && a.line !== null && (!Number.isInteger(a.line) || a.line < 1)) throw new AppError('bad_argument', 'line must be a whole number, as list_todos gives it')
    if (a.done !== undefined && typeof a.done !== 'boolean') throw new AppError('bad_argument', 'done must be true or false')
    const text = strArg(a.text, 'text', 2000)
    if (!a.line && !text) throw new AppError('bad_argument', 'say which item: its line (from list_todos) and/or its text')
    return setTodo(a.memo, { line: a.line || undefined, text, done: a.done !== false })
  },
  import_text_files: async (a) => {
    if (!Array.isArray(a.files) || !a.files.length || a.files.length > 50 || a.files.some((f) => typeof f !== 'string' || f.length > 1000)) throw new AppError('bad_argument', 'files must be a list of 1 to 50 file names like "documents/notes/idea.md"')
    const tag = strArg(a.tag, 'tag', 100).replace(/^#/, '')
    if (tag && /\s/.test(tag)) throw new AppError('bad_argument', 'tag must be one word')
    const results = await importTextFiles(a.files, { tag })
    return { imported: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results }
  },
  backup_database: async () => {
    const r = await backup()
    return { ...r, note: `The backup is in the Documents folder: Memos/${r.name}. It is a tar archive with a copy of Memos' database (${r.memos} memos, the accounts and settings) and the ${r.attachmentFiles} attachment files.` }
  },
  list_backups: async () => ({ backups: await listBackups(), folder: `documents/${BACKUP_DIR}` }),
}
