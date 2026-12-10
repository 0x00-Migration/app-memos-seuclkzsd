// Names for controls of Memos' pages that have none, so that the system agent (which reads the page by
// roles and names) can tell them apart. Memos names its buttons, links and dialogs itself; what is left
// is its editor and the text of each memo, role="textbox" elements without a label.
function name() {
  for (const e of document.querySelectorAll('.memo-editor-root[role="textbox"]:not([aria-label])')) {
    const readonly = e.getAttribute('aria-readonly') === 'true' || e.getAttribute('contenteditable') === 'false'
    if (!readonly) e.setAttribute('aria-label', '备忘输入框 Memo editor')
  }
  // the text of each memo in the list: named after its first line, so that one memo can be told from another
  for (const e of document.querySelectorAll('[role="textbox"][aria-readonly="true"]:not([aria-label]), [role="textbox"][contenteditable="false"]:not([aria-label])')) {
    const first = (e.innerText || '').trim().split('\n')[0].slice(0, 60)
    if (first) e.setAttribute('aria-label', `备忘 Memo: ${first}`)
  }
}
name()
new MutationObserver(name).observe(document.documentElement, { childList: true, subtree: true })
