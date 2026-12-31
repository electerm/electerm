/**
 * Mobile browsers (Safari in particular) capitalize the first letter of text
 * fields by default. `autocapitalize` only inherits from a form owner, so a
 * single attribute on <body> cannot cover the whole app. This installs one
 * renderer-wide rule instead: every input/textarea that does not explicitly
 * set the attribute gets `off`, including ones mounted later by React.
 * The caller decides when to install it (main.jsx, on the first touch/pen
 * pointer event, via store.isTouchDevice's detection path).
 */

const selector = 'input, textarea'
let installed = false

function disableFor (el) {
  if (!el.hasAttribute('autocapitalize')) {
    el.setAttribute('autocapitalize', 'off')
  }
}

function scan (node) {
  if (node.nodeType !== 1 || !node.isConnected) {
    return
  }
  if (node.matches && node.matches(selector)) {
    disableFor(node)
  }
  // Avoid walking leaf nodes (including terminal spans) on every update.
  if (node.childElementCount) node.querySelectorAll(selector).forEach(disableFor)
}

export default function installAutoCapitalizeOff () {
  if (installed) {
    return
  }
  installed = true
  const root = document.documentElement
  scan(root)
  const observer = new window.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        scan(node)
      }
    }
  })
  observer.observe(root, {
    childList: true,
    subtree: true
  })
}
