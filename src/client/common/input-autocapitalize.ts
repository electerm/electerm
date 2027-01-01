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

function disableFor (el: globalThis.Element) {
  if (!el.hasAttribute('autocapitalize')) {
    el.setAttribute('autocapitalize', 'off')
  }
}

function scan (node: globalThis.Node) {
  if (node.nodeType !== 1 || !node.isConnected) {
    return
  }
  const element = node as globalThis.Element
  if (element.matches && element.matches(selector)) {
    disableFor(element)
  }
  // Avoid walking leaf nodes (including terminal spans) on every update.
  if (element.childElementCount) element.querySelectorAll(selector).forEach(disableFor)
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
