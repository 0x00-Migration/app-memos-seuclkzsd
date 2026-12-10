// Names for controls of Memos' pages that have none, so that the system agent (which reads the page by
// roles and names) can tell them apart. Memos names its buttons, links and dialogs itself; what is left
// is its editor, a role="textbox" element without a label.
function name() {
  for (const e of document.querySelectorAll('.memo-editor-root[role="textbox"]:not([aria-label])')) {
    const readonly = e.getAttribute('aria-readonly') === 'true' || e.getAttribute('contenteditable') === 'false'
    if (!readonly) e.setAttribute('aria-label', '备忘输入框 Memo editor')
  }
}
name()
new MutationObserver(name).observe(document.documentElement, { childList: true, subtree: true })
