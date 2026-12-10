// First script of the page (a classic script at the top of <body>, added by the backend to index.html).
//
// The window opens while the Memos server is still starting. This script shows that, asks the backend
// until Memos answers, and only then adds the tag that starts Memos' web client (the backend took it out
// of index.html and left its address in <meta name="acde-entry">). When Memos does not start, it says so
// and offers to try again.
;(function () {
  'use strict'
  var box = document.createElement('div')
  box.id = 'acde-boot'
  box.setAttribute('role', 'status')
  box.setAttribute('aria-live', 'polite')
  var text = document.createElement('p')
  text.textContent = '正在启动 Memos…'
  box.appendChild(text)
  var retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = '重试'
  retry.hidden = true
  box.appendChild(retry)
  document.body.appendChild(box)

  // The content scrolls inside <body> (see page.css). Memos' web client reads the scroll position from the
  // window and listens for scroll events there (to load more memos near the end of the list, to show
  // its "back to top" button): give it the position of <body> and pass the events on.
  var body = document.body
  ;['scrollY', 'pageYOffset'].forEach(function (name) {
    try {
      Object.defineProperty(window, name, { configurable: true, get: function () { return body.scrollTop } })
    } catch (e) {}
  })
  window.scrollTo = window.scroll = function (a, b) {
    var top = a && typeof a === 'object' ? a.top : b
    if (typeof top !== 'number') return
    if (a && typeof a === 'object' && a.behavior === 'smooth' && body.scrollTo) body.scrollTo({ top: top, behavior: 'smooth' })
    else body.scrollTop = top
  }
  body.addEventListener('scroll', function () { window.dispatchEvent(new Event('scroll')) })

  var started = false
  function startClient() {
    if (started) return
    started = true
    box.remove()
    var meta = document.querySelector('meta[name="acde-entry"]')
    var src = meta && meta.getAttribute('content')
    if (!src) {
      document.body.appendChild(box)
      text.textContent = 'Memos 的网页界面缺失（index.html 里没有入口脚本）。请在项目目录重新执行 bun install 和 acdev install。'
      return
    }
    var s = document.createElement('script')
    s.type = 'module'
    s.crossOrigin = ''
    s.src = src
    document.head.appendChild(s)
    window.__acdeMemosStarted = true
  }

  function ask() {
    fetch('/acde/status', { cache: 'no-store' })
      .then(function (r) { return r.json() })
      .then(function (s) {
        if (s.state === 'ready') return startClient()
        if (s.state === 'stopped') {
          text.textContent = 'Memos 没有启动：' + (s.message || '原因不明')
          retry.hidden = false
          return
        }
        text.textContent = '正在启动 Memos…'
        retry.hidden = true
        setTimeout(ask, 200)
      })
      .catch(function () { setTimeout(ask, 400) })
  }
  retry.addEventListener('click', function () {
    retry.hidden = true
    text.textContent = '正在启动 Memos…'
    fetch('/acde/retry', { method: 'POST' }).then(function () { setTimeout(ask, 300) }, function () { setTimeout(ask, 500) })
  })
  ask()

  // the adapter's page module (actions for the system agent, added features); a local file of the package
  var m = document.createElement('script')
  m.type = 'module'
  m.src = '/acde-page/app.js'
  document.head.appendChild(m)
})()
