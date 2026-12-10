// A file chooser inside the page, for every "choose a file" control of Memos (add attachment, insert
// image, avatar, import) and for the adapter's own "import text files" feature.
//
// Memos opens the browser's file dialog by clicking a hidden <input type="file">. On Dopame OS that is
// the system's file dialog; on the machine this app was tested on that dialog never appeared (the
// standard showOpenFilePicker() ended at once as if cancelled), and a system dialog is also nothing the
// system agent can read. So a click on a file input opens this chooser instead: it lists the files of
// the user's Pictures, Documents, Downloads and Desktop folders (read with acde:fs; the folders are
// named in acde.config.jsonc) and hands the chosen ones to the input exactly as the browser's dialog
// would (input.files and a "change" event). The system dialog stays one button away.
import { fs } from 'acde:fs'

const PLACES = [
  ['pictures', '图片'],
  ['documents', '文档'],
  ['downloads', '下载'],
  ['desktop', '桌面'],
]

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
  avif: 'image/avif', heic: 'image/heic', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', json: 'application/json', csv: 'text/csv', html: 'text/html',
  zip: 'application/zip', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
export const mimeOf = (name) => MIME[(/\.([^.]+)$/.exec(name) || [])[1]?.toLowerCase()] || 'application/octet-stream'

/** does the file name fit the input's accept attribute ("" fits everything) */
function accepted(name, accept) {
  const list = String(accept || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (!list.length) return true
  const type = mimeOf(name)
  const lower = name.toLowerCase()
  return list.some((a) => (a.startsWith('.') ? lower.endsWith(a) : a.endsWith('/*') ? type.startsWith(a.slice(0, -1)) : type === a))
}

function size(n) {
  if (!(n >= 0)) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Reads a file of one of the app's folders as a File object. */
export async function readFile(root, path) {
  const r = await fs.readBytes(root, path)
  const name = path.split('/').pop()
  return new File([r.data], name, { type: mimeOf(name), lastModified: r.modifiedMs || Date.now() })
}

/** Hands files to a file input the way the browser's own dialog does. */
export function giveFiles(input, files) {
  let set = false
  try {
    const dt = new DataTransfer()
    for (const f of files) dt.items.add(f)
    input.files = dt.files
    set = input.files && input.files.length === files.length
  } catch {}
  if (!set) {
    // no DataTransfer here: let the handlers read the files from the element for this one event
    Object.defineProperty(input, 'files', { configurable: true, get: () => files })
    setTimeout(() => delete input.files, 0)
  }
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

const el = (tag, props = {}, children = []) => {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') n.textContent = v
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn)
    else if (v !== undefined && v !== false) n.setAttribute(k, v === true ? '' : v)
  }
  for (const c of [].concat(children)) if (c) n.appendChild(c)
  return n
}

let open = null

export function closePicker() {
  if (!open) return
  open.box.remove()
  document.removeEventListener('keydown', open.onKey, true)
  open = null
}

/** Opens the chooser for a file input. */
export async function openPicker(input, options = {}) {
  closePicker()
  const multiple = !!input.multiple
  const accept = input.accept || ''
  const state = { root: '', path: '', chosen: new Map() }

  const title = el('h2', { id: 'acde-picker-title', text: accept.startsWith('image/') ? '选择图片' : '选择文件' })
  const places = el('div', { class: 'acde-picker-places', role: 'group', 'aria-label': '文件夹' })
  const where = el('p', { class: 'acde-picker-where', role: 'status', 'aria-live': 'polite' })
  const up = el('button', { type: 'button', text: '上一级', on: { click: () => show(state.root, state.path.split('/').slice(0, -1).join('/')) } })
  const list = el('ul', { class: 'acde-picker-list', 'aria-label': '文件列表' })
  const note = el('p', { class: 'acde-picker-note', role: 'status', 'aria-live': 'polite' })
  const add = el('button', { type: 'button', class: 'acde-primary', text: '添加所选文件', disabled: true, on: { click: confirm } })
  const cancel = el('button', { type: 'button', text: '取消', on: { click: closePicker } })
  const system = options.pathsOnly ? null : el('button', { type: 'button', text: '改用系统文件对话框…', on: { click: useSystemDialog } })
  const panel = el('div', { class: 'acde-picker-panel' }, [
    title,
    places,
    el('div', { class: 'acde-picker-bar' }, [up, where]),
    list,
    note,
    el('div', { class: 'acde-picker-buttons' }, [system, cancel, add]),
  ])
  const box = el('div', { id: 'acde-picker', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'acde-picker-title' }, [panel])
  box.addEventListener('mousedown', (e) => e.target === box && closePicker())
  // keep the clicks and keys of the chooser away from Memos' own menus and dialogs under it
  for (const ev of ['click', 'pointerdown', 'mousedown', 'focusin']) box.addEventListener(ev, (e) => e.stopPropagation())
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      closePicker()
    }
  }
  document.addEventListener('keydown', onKey, true)
  document.body.appendChild(box)
  open = { box, onKey }

  function refreshButtons() {
    add.disabled = state.chosen.size === 0
    add.textContent = state.chosen.size ? `添加所选文件（${state.chosen.size} 个）` : '添加所选文件'
  }

  async function confirm() {
    if (!state.chosen.size) return
    add.disabled = true
    if (options.pathsOnly) {
      // the caller reads the files itself: tell it which ones
      const picked = [...state.chosen.values()]
      closePicker()
      input.dispatchEvent(new CustomEvent('acde-picked', { detail: picked }))
      return
    }
    note.textContent = '正在读取…'
    try {
      const files = []
      for (const { root, path } of state.chosen.values()) files.push(await readFile(root, path))
      closePicker()
      giveFiles(input, files)
    } catch (e) {
      note.textContent = `读取失败：${e.message || e}`
      refreshButtons()
    }
  }

  async function useSystemDialog() {
    if (typeof window.showOpenFilePicker !== 'function') return void (note.textContent = '这个系统没有提供文件对话框，请从上面的文件夹里选。')
    const t0 = Date.now()
    try {
      const handles = await window.showOpenFilePicker({ multiple })
      const files = []
      for (const h of handles) files.push(await h.getFile())
      if (!files.length) return
      closePicker()
      giveFiles(input, files)
    } catch (e) {
      // a dialog that "was cancelled" within a moment was never shown
      if (Date.now() - t0 < 700) note.textContent = '系统文件对话框没有打开，请从上面的文件夹里选。'
    }
  }

  async function show(root, path) {
    state.root = root
    state.path = path
    for (const b of places.children) b.setAttribute('aria-pressed', String(b.dataset.root === root))
    const label = (PLACES.find((p) => p[0] === root) || [])[1] || root
    where.textContent = `${label}${path ? ' / ' + path.split('/').join(' / ') : ''}`
    up.disabled = !path
    list.replaceChildren(el('li', { text: '正在读取…' }))
    let entries
    try {
      entries = (await fs.list(root, path)).entries || []
    } catch (e) {
      list.replaceChildren(el('li', { text: e.code === 'ENOENT' ? '这个文件夹不存在。' : `打不开这个文件夹：${e.message || e}` }))
      return
    }
    if (state.root !== root || state.path !== path) return
    const rows = []
    for (const entry of entries) {
      const isDir = entry.kind === 'directory' || entry.kind === 'folder' || entry.kind === 'dir'
      const full = path ? `${path}/${entry.name}` : entry.name
      if (isDir) {
        rows.push(el('li', {}, [el('button', { type: 'button', class: 'acde-picker-dir', text: `📁 ${entry.name}`, 'aria-label': `文件夹 ${entry.name}`, on: { click: () => show(root, full) } })]))
        continue
      }
      if (!accepted(entry.name, accept)) continue
      const key = `${root}:${full}`
      const b = el('button', {
        type: 'button', class: 'acde-picker-file', 'aria-pressed': String(state.chosen.has(key)), 'aria-label': `文件 ${entry.name}`,
        on: {
          click: () => {
            if (state.chosen.has(key)) state.chosen.delete(key)
            else {
              if (!multiple) {
                state.chosen.clear()
                for (const other of list.querySelectorAll('button[aria-pressed="true"]')) other.setAttribute('aria-pressed', 'false')
              }
              state.chosen.set(key, { root, path: full })
            }
            b.setAttribute('aria-pressed', String(state.chosen.has(key)))
            refreshButtons()
          },
          dblclick: () => {
            if (!state.chosen.has(key)) state.chosen.set(key, { root, path: full })
            void confirm()
          },
        },
      }, [el('span', { text: entry.name }), el('span', { class: 'acde-picker-size', text: size(entry.size) })])
      rows.push(el('li', {}, [b]))
    }
    if (!rows.length) rows.push(el('li', { text: accept ? '这个文件夹里没有可选的文件。' : '这个文件夹是空的。' }))
    list.replaceChildren(...rows)
  }

  let roots = []
  try {
    roots = await fs.roots()
  } catch (e) {
    note.textContent = `读不到文件夹：${e.message || e}`
  }
  if (open?.box !== box) return
  let first = ''
  for (const [id, label] of PLACES) {
    const root = roots.find((r) => r.id === id)
    if (!root || root.mode === 'unavailable') continue
    first ||= id
    places.appendChild(el('button', { type: 'button', text: label, 'data-root': id, 'aria-pressed': 'false', on: { click: () => show(id, '') } }))
  }
  if (!first) {
    list.replaceChildren(el('li', { text: '没有可用的文件夹。' }))
    up.disabled = true
  } else await show(first, '')
  ;(places.querySelector('button') || cancel).focus()
}

// every click on a file input (Memos clicks its hidden inputs from its menus) opens the chooser instead
// of the browser's dialog
document.addEventListener(
  'click',
  (e) => {
    const t = e.target
    if (!(t instanceof HTMLInputElement) || t.type !== 'file' || t.disabled) return
    e.preventDefault()
    e.stopPropagation()
    void openPicker(t)
  },
  true,
)
