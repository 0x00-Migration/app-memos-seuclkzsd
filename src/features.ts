// Routes of the features this app adds to Memos (README, "新功能"), under /acde/.
//
//   POST /acde/backup    a consistent copy of Memos' database (memos, attachments, accounts, settings) as
//                        the response body. The page writes it into Documents/Memos.
import { Database } from 'bun:sqlite'
import { createReadStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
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
    // VACUUM INTO writes a complete, consistent copy while Memos keeps using the database
    const db = new Database(dbFile, { readonly: true })
    try {
      db.run(`VACUUM INTO '${out.replace(/'/g, "''")}'`)
    } finally {
      db.close()
    }
    // count what is in the copy, for the page to show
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
    const size = statSync(out).size
    res.writeHead(200, {
      'content-type': 'application/vnd.sqlite3',
      'cache-control': 'no-store',
      'content-length': String(size),
      'x-memos-count': String(memos),
      'x-attachment-count': String(attachments),
    })
    await new Promise<void>((resolve) => {
      const s = createReadStream(out)
      s.on('error', () => {
        res.destroy()
        resolve()
      })
      s.on('close', () => resolve())
      s.pipe(res)
    })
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
