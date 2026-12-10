// Unpacks what ships inside the app from the archives in prebuilt/:
//
//   vendor/memos/memos   the Memos server: the official linux_amd64 release binary (statically linked Go)
//   vendor/web           the Memos web client, built from upstream/web at the same version with patches/
//                        applied (scripts/build-web.sh)
//
// and copies the files of the web client (scripts, styles, images) into public/, the folder acdev packs
// as the app's own pages: Dopame loads module scripts only from files of the package, not from the
// backend, and the web client is made of module scripts. (index.html is not copied: the backend sends
// it, with the adapter's tags added. public/acde-page/ is the adapter's own.)
//
// Runs on `bun install` (postinstall) and by hand with `bun run unpack`. It needs no network: the archives
// are in the repository. Each is checked against the SHA-256 in prebuilt/SHA256SUMS before anything is
// unpacked, and vendor/ only ever holds complete folders (a folder is filled under another name and
// renamed at the end). Needs `tar` on the system.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const PREBUILT = join(ROOT, 'prebuilt')
const VENDOR = join(ROOT, 'vendor')
const REV = 'r1'

function sums(): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of readFileSync(join(PREBUILT, 'SHA256SUMS'), 'utf8').split('\n')) {
    const m = /^([0-9a-f]{64})\s+(\S+)$/.exec(line.trim())
    if (m) out.set(m[2], m[1])
  }
  return out
}

const stampFile = (name: string) => join(VENDOR, `.${name}.version`)

function unpack(name: string, archive: string, check: string): string {
  const want = sums().get(archive)
  if (!want) throw new Error(`unpack: prebuilt/SHA256SUMS has no line for ${archive}`)
  const stamp = `${want} ${REV}`
  const final = join(VENDOR, name)
  if (existsSync(join(final, check)) && existsSync(stampFile(name)) && readFileSync(stampFile(name), 'utf8').trim() === stamp) {
    console.log(`unpack: ${name} is in vendor/`)
    return stamp
  }
  const file = join(PREBUILT, archive)
  if (!existsSync(file)) throw new Error(`unpack: prebuilt/${archive} is missing (is the checkout complete?)`)
  const got = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (got !== want) throw new Error(`unpack: ${archive}: SHA-256 is ${got}, expected ${want} (is the checkout complete?)`)
  const staging = join(VENDOR, `.${name}-staging`)
  rmSync(staging, { recursive: true, force: true })
  rmSync(final, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  const r = spawnSync('tar', ['-xzf', file, '-C', staging], { stdio: 'inherit' })
  if (r.error) throw new Error(`unpack: tar could not be started: ${r.error.message}`)
  if (r.status !== 0) throw new Error(`unpack: tar ended with code ${r.status}`)
  if (!existsSync(join(staging, check))) throw new Error(`unpack: ${archive} has no ${check}`)
  renameSync(staging, final)
  writeFileSync(stampFile(name), stamp + '\n')
  console.log(`unpack: ${name} is in vendor/`)
  return stamp
}

/** public/ = the adapter's own acde-page/ plus the files of vendor/web (without index.html) */
function mirrorClient(version: string) {
  const dist = join(VENDOR, 'web')
  const pub = join(ROOT, 'public')
  const stamp = join(pub, '.client.version')
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === version) return console.log('unpack: the web client is in public/')
  mkdirSync(pub, { recursive: true })
  for (const name of readdirSync(pub)) if (name !== 'acde-page') rmSync(join(pub, name), { recursive: true, force: true })
  for (const name of readdirSync(dist)) {
    if (name === 'index.html' || name === 'acde-page') continue
    cpSync(join(dist, name), join(pub, name), { recursive: true })
  }
  writeFileSync(stamp, version + '\n')
  console.log('unpack: the web client is in public/')
}

mkdirSync(VENDOR, { recursive: true })
unpack('memos', 'memos_26.11.3_linux_amd64.tar.gz', 'memos')
chmodSync(join(VENDOR, 'memos', 'memos'), 0o755)
mirrorClient(unpack('web', 'web.tar.gz', 'index.html'))
