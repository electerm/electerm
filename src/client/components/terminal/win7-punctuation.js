/**
 * On Windows 7 the IME can commit punctuation after xterm's zero-delay
 * keyCode 229 textarea check. Consume the edit before it changes the
 * textarea so that the check cannot send the same character twice.
 */
export function bindWin7Punctuation (term) {
  const { textarea } = term
  let processKey = false
  textarea.addEventListener('keydown', event => {
    processKey = event.keyCode === 229
  }, true)
  textarea.addEventListener('keyup', () => { processKey = false }, true)
  textarea.addEventListener('beforeinput', event => {
    if (processKey && event.cancelable && !event.isComposing &&
        event.inputType === 'insertText' && (event.data === '，' || event.data === '。')) {
      event.preventDefault()
      term.input(event.data, true)
    }
  })
}
