// Links to other sites open in the system's default browser.
//
// An app window has no address bar and no "back": following a link to another site inside it would
// replace Memos with that site and leave no way to return. Memos shows the links of a memo as ordinary
// <a href> elements and uses window.open in a few places (the map). Both are handed to the system here
// (acde:open with an "open-link" request; the app asks for the openFiles capability for it).
// Links inside the app (the same origin) are left to Memos.
import { open } from 'acde:open'

const EXTERNAL = /^(https?:|mailto:)/i

function external(href) {
  try {
    const url = new URL(href, location.href)
    if (!EXTERNAL.test(url.protocol)) return ''
    if (url.origin === location.origin) return ''
    return url.href
  } catch {
    return ''
  }
}

function say(text) {
  let box = document.getElementById('acde-toast')
  if (!box) {
    box = document.createElement('div')
    box.id = 'acde-toast'
    box.setAttribute('role', 'status')
    box.setAttribute('aria-live', 'polite')
    document.body.appendChild(box)
  }
  box.textContent = text
  box.hidden = false
  clearTimeout(say.timer)
  say.timer = setTimeout(() => (box.hidden = true), 4000)
}

async function openOutside(url) {
  try {
    await open({ kind: 'open-link', url })
    say(`已在系统浏览器中打开：${url}`)
  } catch (e) {
    say(`没能打开链接 ${url}：${(e && e.message) || e}`)
  }
}

document.addEventListener(
  'click',
  (e) => {
    if (e.defaultPrevented || e.button !== 0) return
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null
    if (!a || a.hasAttribute('download')) return
    const url = external(a.getAttribute('href'))
    if (!url) return
    e.preventDefault()
    e.stopPropagation()
    void openOutside(url)
  },
  true,
)

const nativeOpen = window.open.bind(window)
window.open = (href, ...rest) => {
  const url = href ? external(String(href)) : ''
  if (!url) return nativeOpen(href, ...rest)
  void openOutside(url)
  return null
}
