export default function findParentBySel (node: EventTarget | null | undefined, sel: string): globalThis.Element | false {
  if (!node) {
    return false
  }
  let parent = node as globalThis.Element | null
  if (!parent || !parent.matches) {
    return false
  }
  if (parent.matches(sel)) {
    return parent
  }
  let res: globalThis.Element | false = false
  while (parent !== document.body) {
    parent = parent.parentNode as globalThis.Element | null
    if (!parent || !parent.matches) {
      break
    }
    if (parent.matches(sel)) {
      res = parent
      break
    }
  }
  return res
}
