// The "Dopame 扩展功能" button and dialog: the entries of the four features this app adds to Memos
// (features.js). The button sits at the lower right corner of the window.
import { AppError, token } from './api.js'
import { IMPORT_ACCEPT, backup, importTextFiles, listBackups, review, setTodo, todos } from './features.js'
import { openPicker } from './picker.js'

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
const when = (iso) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false })
}
const kb = (n) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

let dialog = null

function close() {
  if (!dialog) return
  dialog.remove()
  document.removeEventListener('keydown', onKey, true)
  dialog = null
  button.setAttribute('aria-expanded', 'false')
}
function onKey(e) {
  // the file chooser (picker.js) may be open above this dialog: Escape closes that one first
  if (e.key === 'Escape' && !document.getElementById('acde-picker')) {
    e.stopPropagation()
    close()
  }
}

const TABS = [
  ['review', '回顾', showReview],
  ['todos', '待办汇总', showTodos],
  ['import', '导入文本文件', showImport],
  ['backup', '备份', showBackup],
]

async function open(tab = 'review') {
  close()
  const tabs = el('div', { class: 'acde-tabs', role: 'group', 'aria-label': '功能' })
  const body = el('div', { class: 'acde-ext-body' })
  const status = el('p', { class: 'acde-ext-status', role: 'status', 'aria-live': 'polite' })
  const panel = el('div', { class: 'acde-dialog-panel acde-ext-panel' }, [
    el('h2', { id: 'acde-ext-title', text: 'Dopame 扩展功能' }),
    tabs,
    body,
    status,
    el('div', { class: 'acde-dialog-buttons' }, [el('button', { type: 'button', text: '关闭', on: { click: close } })]),
  ])
  dialog = el('div', { class: 'acde-dialog', id: 'acde-ext', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'acde-ext-title' }, [panel])
  dialog.addEventListener('mousedown', (e) => e.target === dialog && close())
  for (const ev of ['click', 'pointerdown', 'mousedown', 'focusin']) dialog.addEventListener(ev, (e) => e.stopPropagation())
  document.addEventListener('keydown', onKey, true)
  const ctx = { body, say: (t) => (status.textContent = t || '') }
  const select = async (id) => {
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.tab === id))
    body.replaceChildren(el('p', { text: '正在读取…' }))
    ctx.say('')
    try {
      if (!(await token())) return body.replaceChildren(el('p', { text: '还没有登录 Memos。请先在窗口里登录（全新安装时先创建管理员账号），再使用这些功能。' }))
      await TABS.find((t) => t[0] === id)[2](ctx)
    } catch (e) {
      body.replaceChildren(el('p', { text: `出错了：${e.message || e}` }))
    }
  }
  for (const [id, label] of TABS) tabs.appendChild(el('button', { type: 'button', text: label, 'data-tab': id, 'aria-pressed': 'false', on: { click: () => select(id) } }))
  document.body.appendChild(dialog)
  button.setAttribute('aria-expanded', 'true')
  await select(tab)
  tabs.querySelector('[aria-pressed="true"]')?.focus()
}

const memoCard = (m) =>
  el('li', { class: 'acde-memo' }, [
    el('p', { class: 'acde-memo-time', text: when(m.createTime) }),
    el('p', { class: 'acde-memo-text', text: m.content }),
    m.attachments.length ? el('p', { class: 'acde-memo-time', text: `附件：${m.attachments.map((a) => a.filename).join('、')}` }) : null,
  ])

async function showReview(ctx) {
  const r = await review({ count: 3 })
  if (!r.total) return ctx.body.replaceChildren(el('p', { text: '还没有备忘。写几条之后，这里会随机挑出几条让你重读。' }))
  ctx.body.replaceChildren(...[
    el('p', { text: `从 ${r.total} 条备忘里随机挑出 ${r.random.length} 条：` }),
    el('ul', { class: 'acde-memo-list', 'aria-label': '随机回顾' }, r.random.map(memoCard)),
    el('p', { text: r.onThisDay.length ? `往年今日写下的备忘（${r.onThisDay.length} 条）：` : '往年的今天没有写过备忘。' }),
    r.onThisDay.length ? el('ul', { class: 'acde-memo-list', 'aria-label': '往年今日' }, r.onThisDay.map(memoCard)) : null,
    el('div', { class: 'acde-row' }, [el('button', { type: 'button', text: '换一批', on: { click: () => showReview(ctx).catch((e) => ctx.say(`出错了：${e.message || e}`)) } })]),
  ].filter(Boolean))
}

async function showTodos(ctx) {
  const items = await todos({ includeDone: true })
  const open = items.filter((t) => !t.done)
  if (!items.length) return ctx.body.replaceChildren(el('p', { text: '备忘里还没有待办事项。在备忘里写一行“- [ ] 要做的事”，它就会出现在这里。' }))
  const row = (t) => {
    const box = el('input', { type: 'checkbox', 'aria-label': `${t.done ? '已完成' : '待办'}：${t.text}` })
    box.checked = t.done
    box.addEventListener('change', async () => {
      box.disabled = true
      try {
        await setTodo(t.memo, { line: t.line, text: t.text, done: box.checked })
        ctx.say(box.checked ? `已勾掉：${t.text}` : `已恢复为待办：${t.text}`)
        await showTodos(ctx)
      } catch (e) {
        box.checked = !box.checked
        box.disabled = false
        ctx.say(`没有改成：${e.message || e}`)
      }
    })
    return el('li', { class: t.done ? 'acde-todo acde-done' : 'acde-todo' }, [el('label', {}, [box, el('span', { text: t.text })]), el('span', { class: 'acde-memo-time', text: when(t.memoTime) })])
  }
  ctx.body.replaceChildren(
    el('p', { text: `所有备忘里的待办事项：未完成 ${open.length} 项，已完成 ${items.length - open.length} 项。勾选即改写所在备忘里的那一行。` }),
    el('ul', { class: 'acde-memo-list', 'aria-label': '待办事项' }, [...open, ...items.filter((t) => t.done)].map(row)),
  )
}

async function showImport(ctx) {
  const tag = el('input', { type: 'text', id: 'acde-import-tag', value: '导入', maxlength: '50', 'aria-label': '给导入的备忘加的标签（可留空）' })
  const results = el('ul', { class: 'acde-memo-list', 'aria-label': '导入结果' })
  // a file input the chooser hands its files to; the chooser tells folder and path through the file names
  const chosen = []
  const choose = el('button', {
    type: 'button', class: 'acde-primary', text: '选择文件并导入…',
    on: {
      click: () => {
        const input = el('input', { type: 'file', accept: IMPORT_ACCEPT, multiple: true })
        input.addEventListener('acde-picked', async (e) => {
          const files = e.detail.map((f) => `${f.root}/${f.path}`)
          choose.disabled = true
          ctx.say(`正在导入 ${files.length} 个文件…`)
          try {
            const t = tag.value.trim().replace(/^#/, '')
            if (t && /\s/.test(t)) throw new AppError('bad_argument', '标签里不能有空格')
            const r = await importTextFiles(files, { tag: t })
            chosen.push(...r)
            results.replaceChildren(...chosen.map((x) => el('li', { text: x.ok ? `✓ ${x.file} → ${x.memos.length} 条备忘` : `✗ ${x.file}：${x.error}` })))
            ctx.say(`导入完成：成功 ${r.filter((x) => x.ok).length} 个文件，失败 ${r.filter((x) => !x.ok).length} 个。新备忘已出现在列表里。`)
          } catch (err) {
            ctx.say(`没有导入：${err.message || err}`)
          }
          choose.disabled = false
        })
        void openPicker(input, { pathsOnly: true })
      },
    },
  })
  ctx.body.replaceChildren(
    el('p', { text: '把“图片、文档、下载、桌面”文件夹里的文本文件（.md、.markdown、.txt）变成备忘：每个文件一条，正文就是文件内容；太长的文件按段落分成几条。' }),
    el('div', { class: 'acde-row' }, [el('label', { for: 'acde-import-tag', text: '加标签 #' }), tag, choose]),
    results,
  )
}

async function showBackup(ctx) {
  const list = el('ul', { class: 'acde-memo-list', 'aria-label': '已有的备份' })
  const refresh = async () => {
    const backups = await listBackups()
    list.replaceChildren(...(backups.length ? backups.map((b) => el('li', { text: `${b.name}（${kb(b.bytes)}）` })) : [el('li', { text: '还没有备份。' })]))
  }
  const make = el('button', {
    type: 'button', class: 'acde-primary', text: '立即备份',
    on: {
      click: async () => {
        make.disabled = true
        ctx.say('正在备份…')
        try {
          const r = await backup()
          ctx.say(`备份完成：文档/Memos/${r.name}（${kb(r.bytes)}，含 ${r.memos} 条备忘、${r.attachmentFiles} 个附件文件）`)
          await refresh()
        } catch (e) {
          ctx.say(`备份失败：${e.message || e}`)
        }
        make.disabled = false
      },
    },
  })
  ctx.body.replaceChildren(
    el('p', { text: '把 Memos 的全部数据打成一个 tar 归档，放到“文档/Memos”文件夹，文件名带日期和时间。归档里是数据库的完整副本（全部备忘、账号和设置）和所有附件文件。备份时不用停下 Memos。' }),
    el('div', { class: 'acde-row' }, [make]),
    el('p', { text: '“文档/Memos”里已有的备份：' }),
    list,
  )
  await refresh()
}

const button = el('button', { type: 'button', id: 'acde-ext-button', 'aria-label': 'Dopame 扩展功能', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Dopame 扩展功能：回顾、待办汇总、导入文本文件、备份', text: '⊕ 扩展功能', on: { click: () => (dialog ? close() : void open()) } })
const mount = () => document.body && !button.isConnected && document.body.appendChild(button)
mount()
// Memos' web client owns <body>; put the button back should it ever be removed
new MutationObserver(mount).observe(document.documentElement, { childList: true, subtree: false })
setInterval(mount, 2000)

export { open as openExtensions }
