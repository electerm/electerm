export default function hasActiveInput (className = 'ant-input-search'): true | globalThis.Element | null {
  const activeElement = document.activeElement
  const isInput = activeElement && (
    activeElement.tagName === 'INPUT' ||
    activeElement.tagName === 'TEXTAREA'
  )
  const hasClass = className ? activeElement?.classList.contains(className) : true
  const hasInputDropDown = document.querySelector('.input-context-menu')
  return (isInput && hasClass) || hasInputDropDown
}
