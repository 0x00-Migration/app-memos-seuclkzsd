// Routes of the features this app adds to Memos (README, "新功能"), under /acde/.
//
//   POST /acde/backup    a tar archive with a consistent copy of Memos' database and the attachment files, as
//                        the response body. The page writes it into Documents/Memos.
import { Database } from 'bun:sqlite'
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'

export interface Ctx {
  state: () => string
  dataDir: string
}

function json(res: ServerResponse, code: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(text)) })
  res.end(text)
}

let backupRunning = false

// ---- a tar archive, written by hand (the sandbox has no tar program to rely on) ----

function tarHeader(name: string, size: number, mtimeS: number, type = '0'): Buffer {
  const b = Buffer.alloc(512)
  b.write(name, 0, 100, 'utf8')
  b.write('0000644\0', 100, 'latin1')
  b.write('0000000\0', 108, 'latin1')
  b.write('0000000\0', 116, 'latin1')
  b.write(size.toString(8).padStart(11, '0') + '\0', 124, 'latin1')
  b.write(Math.max(0, Math.floor(mtimeS)).toString(8).padStart(11, '0') + '\0', 136, 'latin1')
  b.write('        ', 148, 'latin1')
  b.write(type, 156, 'latin1')
  b.write('ustar\0', 257, 'latin1')
  b.write('00', 263, 'latin1')
  let sum = 0
  for (const x of b) sum += x
  b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'latin1')
  return b
}
const padTo512 = (n: number) => (512 - (n % 512)) % 512

/** the blocks that come before a file's content: its header, and for a long name a GNU "long name" entry first */
function tarEntryHead(name: string, size: number, mtimeS: number): Buffer {
  if (Buffer.byteLength(name) <= 100) return tarHeader(name, size, mtimeS)
  const long = Buffer.from(name + '\0', 'utf8')
  // the short name in the header itself is only read by programs that do not know long-name entries
  const short = Buffer.from(name, 'utf8').subarray(0, 100).toString('latin1').replace(/[^\x20-\x7e]/g, '_')
  return Buffer.concat([tarHeader('././@LongLink', long.length, 0, 'L'), long, Buffer.alloc(padTo512(long.length)), tarHeader(short, size, mtimeS)])
}

function write(res: ServerResponse, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (res.destroyed) return reject(new Error('the page went away'))
    if (res.write(chunk)) resolve()
    else res.once('drain', () => resolve())
  })
}

function sendFile(res: ServerResponse, file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = createReadStream(file)
    s.on('error', reject)
    s.on('end', () => resolve())
    s.on('data', (c) => {
      if (!res.write(c)) {
        s.pause()
        res.once('drain', () => s.resume())
      }
    })
  })
}

// The backup is one tar archive:
//   memos_prod.db   a complete, consistent copy of Memos' database (memos, accounts, settings), made with
//                   VACUUM INTO while Memos keeps running
//   assets/...      the attachment files. Memos stores an attachment as a file in <data>/assets by
//                   default; the database only holds its path.
// Unpacked over Memos' data directory it restores everything (README, "新功能").
async function backup(res: ServerResponse, ctx: Ctx) {
  const dbFile = join(ctx.dataDir, 'memos_prod.db')
  if (!existsSync(dbFile)) return json(res, 404, { error: 'no_database', message: 'Memos has not created its database yet' })
  if (backupRunning) return json(res, 409, { error: 'busy', message: 'a backup is being made already' })
  backupRunning = true
  const tmpDir = join(ctx.dataDir, '..', 'tmp')
  const out = join(tmpDir, `backup-${Date.now()}.db`)
  try {
    mkdirSync(tmpDir, { recursive: true })
    rmSync(out, { force: true })
    const db = new Database(dbFile, { readonly: true })
    try {
      db.run(`VACUUM INTO '${out.replace(/'/g, "''")}'`)
    } finally {
      db.close()
    }
    const copy = new Database(out, { readonly: true })
    let memos = 0
    let attachments = 0
    try {
      memos = (copy.query('SELECT count(*) AS n FROM memo').get() as { n: number }).n
      attachments = (copy.query('SELECT count(*) AS n FROM attachment').get() as { n: number }).n
    } catch {
    } finally {
      copy.close()
    }
    // the attachment files, as they are now
    const files: { name: string; path: string; size: number; mtime: number }[] = []
    const walk = (dir: string, rel: string) => {
      let names: string[] = []
      try {
        names = readdirSync(dir).sort()
      } catch {
        return
      }
      for (const n of names) {
        const full = join(dir, n)
        let st
        try {
          st = statSync(full)
        } catch {
          continue
        }
        if (st.isDirectory()) walk(full, `${rel}/${n}`)
        else if (st.isFile()) files.push({ name: `${rel}/${n}`, path: full, size: st.size, mtime: st.mtimeMs / 1000 })
      }
    }
    walk(join(ctx.dataDir, 'assets'), 'assets')
    const dbStat = statSync(out)
    const entries = [{ name: 'memos_prod.db', path: out, size: dbStat.size, mtime: Date.now() / 1000 }, ...files]
    const heads = entries.map((e) => tarEntryHead(e.name, e.size, e.mtime))
    const total = entries.reduce((n, e, i) => n + heads[i].length + e.size + padTo512(e.size), 0) + 1024
    res.writeHead(200, {
      'content-type': 'application/x-tar',
      'cache-control': 'no-store',
      'content-length': String(total),
      'x-memos-count': String(memos),
      'x-attachment-count': String(attachments),
      'x-file-count': String(files.length),
    })
    for (let i = 0; i < entries.length; i++) {
      await write(res, heads[i])
      // a file that changed size since it was listed would break the archive: check before sending
      if (statSync(entries[i].path).size !== entries[i].size) throw new Error(`${entries[i].name} changed while the backup was made`)
      await sendFile(res, entries[i].path)
      const pad = padTo512(entries[i].size)
      if (pad) await write(res, Buffer.alloc(pad))
    }
    await write(res, Buffer.alloc(1024))
    res.end()
  } catch (e) {
    if (!res.headersSent) json(res, 500, { error: 'backup_failed', message: String((e as Error).message || e) })
    else res.destroy()
  } finally {
    backupRunning = false
    rmSync(out, { force: true })
  }
}

export async function handleFeature(req: IncomingMessage, res: ServerResponse, url: URL, ctx: Ctx): Promise<boolean> {
  if (url.pathname === '/acde/backup' && req.method === 'POST') {
    if (ctx.state() !== 'ready') return json(res, 503, { error: 'not_ready', message: 'Memos is not running' }), true
    await backup(res, ctx)
    return true
  }
  return false
}
