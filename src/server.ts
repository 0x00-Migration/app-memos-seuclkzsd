// Backend entry of the app. It runs no Memos code itself: it starts the Memos server (a Go program that
// ships in the package) as a child process and passes the page's requests on.
//
//   page (http://acde.local) -> this backend (listen(PORT): a unix socket made by the runtime)
//                            -> Memos (vendor/memos/memos) on a unix socket of its own
//
// Nothing is written into the install directory: Memos keeps its database and attachments in
// ACDE_APP_DATA/memos.
import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect, createServer as createNetServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { handleFeature } from './features'

const HERE = import.meta.dir
const ROOT = join(HERE, '..')
const MEMOS_BIN = join(ROOT, 'vendor', 'memos', 'memos')
const DIST = join(ROOT, 'vendor', 'web')

const DATA = process.env.ACDE_APP_DATA || join(process.cwd(), '.devdata')
const SOCKETS = process.env.ACDE_APP_SOCKETS || join(tmpdir(), `memos-acde-${process.pid}`)
const PORT = Number(process.env.PORT || 3000)
const MEMOS_DATA = join(DATA, 'memos')

// A unix socket path cannot be longer than about 107 bytes; when the app's socket folder is deeper than
// that, Memos listens in /tmp instead (private to the app on Dopame OS).
const MEMOS_SOCKET = (() => {
  const wanted = join(SOCKETS, 'memos.sock')
  if (Buffer.byteLength(wanted) <= 100) return wanted
  return join(tmpdir(), `memos-acde-${process.pid}`, 'memos.sock')
})()

// starting: Memos is coming up.  ready: Memos answers.  stopped: Memos ended and was not started again.
type State = 'starting' | 'ready' | 'stopped'
let state: State = 'starting'
let lastError = ''
let stopping = false
let memos: ChildProcess | undefined
let restarts = 0
let generation = 0
const recent: string[] = []

function log(...a: unknown[]) {
  console.log('[memos-app]', ...a)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One request to Memos; resolves to the status code and body. */
export function memosRequest(method: string, path: string, headers: Record<string, string> = {}, body?: string | Buffer, ms = 30_000): Promise<{ status: number; body: Buffer; headers: IncomingMessage['headers'] }> {
  return new Promise((resolve, reject) => {
    const h: Record<string, string> = { ...headers }
    if (body !== undefined) h['content-length'] = String(Buffer.byteLength(body))
    const req = httpRequest({ socketPath: MEMOS_SOCKET, path, method, headers: h, timeout: ms, agent: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks), headers: res.headers }))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.end(body)
  })
}

async function memosAnswers(): Promise<boolean> {
  try {
    return (await memosRequest('GET', '/healthz', {}, undefined, 2000)).status === 200
  } catch {
    return false
  }
}

function childEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string') env[k] = v
  // settings of the runtime that only concern this JS backend
  for (const k of ['BUN_OPTIONS', 'NODE_OPTIONS', 'PORT']) delete env[k]
  return env
}

async function start() {
  if (stopping) return
  const mine = ++generation
  state = 'starting'
  lastError = ''
  if (!existsSync(MEMOS_BIN)) {
    state = 'stopped'
    lastError = `Memos is missing from the package (${MEMOS_BIN}); run "bun install" in the project before building`
    return log(lastError)
  }
  try {
    for (const d of [DATA, MEMOS_DATA, join(MEMOS_SOCKET, '..')]) mkdirSync(d, { recursive: true })
    rmSync(MEMOS_SOCKET, { force: true })
    // a package that travelled as a zip has lost the executable bit
    if (!(statSync(MEMOS_BIN).mode & 0o100)) chmodSync(MEMOS_BIN, 0o755)
  } catch (e) {
    state = 'stopped'
    lastError = `Memos could not be prepared: ${(e as Error).message}`
    return log(lastError)
  }
  const args = [
    '--data', MEMOS_DATA,
    '--unix-sock', MEMOS_SOCKET,
    // the page's origin in Dopame
    '--instance-url', 'http://acde.local',
    // every request comes from this app's own window: nobody to hold back, and a limit would only get in
    // the way of the one user
    '--rate-limit=false',
  ]
  log(`starting Memos (data in ${MEMOS_DATA}, socket ${MEMOS_SOCKET})`)
  const child = spawn(MEMOS_BIN, args, { cwd: MEMOS_DATA, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
  memos = child
  const out = (b: Buffer) => {
    for (const raw of b.toString().split('\n')) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trim()
      if (!line) continue
      recent.push(line)
      if (recent.length > 40) recent.shift()
      if (/level=(WARN|ERROR)|started successfully|panic|fatal/i.test(line)) log('memos:', line.slice(0, 600))
    }
  }
  child.stdout?.on('data', out)
  child.stderr?.on('data', out)
  child.on('error', (e) => {
    if (memos === child) memos = undefined
    state = 'stopped'
    lastError = `Memos could not be started: ${e.message}`
    log(lastError)
  })
  child.on('exit', (code, signal) => {
    if (memos !== child) return
    memos = undefined
    if (stopping || mine !== generation) return
    log(`Memos exited (code ${code}, signal ${signal})`)
    if (state === 'ready') restarts = 0
    if (restarts < 3) {
      restarts++
      state = 'starting'
      setTimeout(() => void start(), 500)
    } else {
      state = 'stopped'
      lastError = `Memos stopped (code ${code}).\n${recent.slice(-4).join('\n')}`.slice(0, 1500)
    }
  })
  for (let i = 0; i < 600 && memos === child && mine === generation; i++) {
    if (await memosAnswers()) {
      if (memos !== child || mine !== generation) return
      state = 'ready'
      log('Memos is ready')
      return
    }
    await sleep(100)
  }
}

function stopChildren() {
  try {
    memos?.kill('SIGTERM')
  } catch {}
}
function shutdown() {
  if (stopping) return
  stopping = true
  stopChildren()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
process.on('exit', stopChildren)

// ---------------------------------------------------------------------------------------------------
// HTTP

export function json(res: ServerResponse, code: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(text)) })
  res.end(text)
}

export function readBody(req: IncomingMessage, limit = 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

// Routes of the adapter itself, under /acde/ (Memos has nothing there). Only this app's own pages can
// reach the backend at all.
async function handleOwn(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url || '/', 'http://acde.local')
  if (url.pathname === '/acde/status') return json(res, 200, { state, message: lastError })
  if (url.pathname === '/acde/retry' && req.method === 'POST') {
    if (state === 'stopped') {
      restarts = 0
      void start()
    }
    return json(res, 200, { ok: true })
  }
  if (await handleFeature(req, res, url, { state: () => state, dataDir: MEMOS_DATA })) return
  json(res, 404, { error: 'not_found' })
}

function passHeaders(h: IncomingMessage['headers']) {
  const out: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined || k === 'connection' || k === 'keep-alive') continue
    // no conditional requests: the runtime's HTTP client takes a 304 for a broken response
    if (k === 'if-none-match' || k === 'if-modified-since') continue
    out[k] = v
  }
  return out
}

function forward(req: IncomingMessage, res: ServerResponse) {
  const up = httpRequest({ socketPath: MEMOS_SOCKET, path: req.url, method: req.method, headers: passHeaders(req.headers), agent: false }, (ur) => {
    const headers: Record<string, string | string[]> = {}
    for (const [k, v] of Object.entries(ur.headers)) {
      if (v === undefined || k === 'connection' || k === 'keep-alive' || k === 'transfer-encoding') continue
      headers[k] = v
    }
    res.writeHead(ur.statusCode || 502, ur.statusMessage, headers)
    // a stream of events (text/event-stream) must reach the page piece by piece
    if (String(ur.headers['content-type'] || '').includes('text/event-stream')) res.flushHeaders()
    ur.pipe(res)
    res.on('close', () => ur.destroy())
  })
  up.on('error', (e) => {
    log(`forward ${req.method} ${(req.url || '').slice(0, 120)}: ${e.message}`)
    if (res.headersSent) return res.destroy()
    json(res, 502, { error: 'memos_unreachable', message: String(e.message || e) })
  })
  req.pipe(up)
  req.on('aborted', () => up.destroy())
}

// Requests that arrive while Memos is starting wait here instead of failing.
function whenReady(req: IncomingMessage, res: ServerResponse) {
  const t0 = Date.now()
  let gone = false
  res.on('close', () => (gone = true))
  const again = () => {
    if (gone || stopping) return
    if (state === 'ready') return forward(req, res)
    if (state === 'stopped' || Date.now() - t0 > 60_000) return json(res, 503, { error: `memos_${state}`, message: lastError || 'Memos is not running yet' })
    setTimeout(again, 100)
  }
  again()
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
}

function distFile(pathname: string): string | undefined {
  let p: string
  try {
    p = decodeURIComponent(pathname)
  } catch {
    return undefined
  }
  const file = normalize(join(DIST, p))
  if (!file.startsWith(DIST + '/')) return undefined
  try {
    return statSync(file).isFile() ? file : undefined
  } catch {
    return undefined
  }
}

// The web client is a single-page app: every route of it is the same index.html. It is sent from here
// (not by Memos) so that the window has a page at once and can say what is wrong when Memos does not
// start. Compared with the file the web client's build made:
//   - the tag that starts the web client (its entry module) is taken out and its address kept in a <meta>:
//     public/acde-page/boot.js adds the tag when Memos answers, so the client never starts against a
//     server that cannot answer yet
//   - the adapter's boot script and stylesheet are added
let indexCache: { key: string; html: string } | undefined
function indexHtml(): string | undefined {
  const file = join(DIST, 'index.html')
  let st
  try {
    st = statSync(file)
  } catch {
    return undefined
  }
  const key = `${st.size}-${st.mtimeMs}`
  if (indexCache?.key !== key) {
    let entry = ''
    const html = readFileSync(file, 'utf8')
      .replace(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"[^>]*><\/script>/, (_tag, src: string) => {
        entry = src
        return ''
      })
      .replace('</head>', () => `<meta name="acde-entry" content="${entry}"><link rel="stylesheet" href="/acde-page/page.css"></head>`)
      .replace(/(<body[^>]*>)/, '$1<script src="/acde-page/boot.js"></script>')
    if (!entry) log('index.html has no entry module tag: the web client will not start')
    indexCache = { key, html }
  }
  return indexCache.html
}

function sendStatic(req: IncomingMessage, res: ServerResponse, file: string) {
  res.writeHead(200, {
    'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-store',
    'content-length': String(statSync(file).size),
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

// paths Memos answers itself; everything else that is not a file of the web client is a route of the
// single-page app
const SERVER_PATHS = /^\/(api|file|healthz|mcp|explore\/rss\.xml|u\/[^/]+\/rss\.xml|sitemap\.xml|robots\.txt|\.well-known|memos\.api\.[^/]+)(\/|$)/

const server = createServer((req, res) => {
  const url = req.url || '/'
  const pathname = url.split('?')[0]
  if (pathname.startsWith('/acde/')) {
    void handleOwn(req, res).catch((e) => {
      log(`${req.method} ${pathname}: ${(e as Error).message}`)
      if (!res.headersSent) json(res, 500, { error: 'internal', message: String((e as Error).message || e) })
      else res.destroy()
    })
    return
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && !SERVER_PATHS.test(pathname)) {
    const file = pathname === '/' || pathname === '/index.html' ? undefined : distFile(pathname)
    if (file) return sendStatic(req, res, file)
    if (!extname(pathname) || pathname === '/index.html') {
      const html = indexHtml()
      if (html !== undefined) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(html)) })
        return res.end(req.method === 'HEAD' ? undefined : html)
      }
    }
  }
  if (state !== 'ready') return whenReady(req, res)
  forward(req, res)
})

// The runtime's HTTP client keeps connections and reuses them; never close an idle one under it.
server.keepAliveTimeout = 0
server.headersTimeout = 0
server.requestTimeout = 0
server.timeout = 0
// The HTTP server does not listen on PORT itself. The runtime's client sends one request per connection
// and often reads slowly, because the page is busy; when Bun's HTTP server closes such a connection the
// client now and then sees it end before the whole body arrived, and a stylesheet, a script or an API
// answer is lost. So the HTTP server listens on a socket of its own, and what listens on PORT is a plain
// byte relay to it, which hands every byte to the client and only then closes its side.
const INNER = join(SOCKETS, 'http.sock')
mkdirSync(SOCKETS, { recursive: true })
rmSync(INNER, { force: true })
server.listen(INNER)
createNetServer({ allowHalfOpen: true }, (client) => {
  const up = connect(INNER)
  const pump = (from: Socket, to: Socket) => {
    from.on('data', (d: Buffer) => {
      if (!to.write(d)) {
        from.pause()
        to.once('drain', () => from.resume())
      }
    })
    from.on('end', () => to.end())
    from.on('error', () => to.destroy())
    from.on('close', () => !to.writableEnded && to.destroy())
  }
  pump(client, up)
  pump(up, client)
}).listen(PORT, () => log(`backend listening (PORT ${PORT})`))

void start()
