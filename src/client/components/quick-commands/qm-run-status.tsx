/**
 * footer chip for the quick command running in the active tab, with a
 * stop button
 */
import { useRef, useLayoutEffect, type RefObject, type TransitionEvent } from 'react'
import type { ClientStore } from '../../types/platform'
import { auto } from '@electerm/manate/react'
import { LoadingOutlined, BorderOutlined } from '@ant-design/icons'
import './qm.styl'

const e = window.translate

// CSS can't animate a width that follows the text, so when the text
// changes, set the old width, then the new one, and let the transition run
function useWidthTransition (ref: RefObject<globalThis.HTMLSpanElement | null>, text: string) {
  const last = useRef(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) {
      last.current = 0
      return
    }
    el.style.transition = 'none'
    el.style.width = ''
    const from = last.current
    const to = el.getBoundingClientRect().width
    last.current = to
    if (!from || Math.abs(from - to) < 1) {
      el.style.transition = ''
      return
    }
    el.style.width = from + 'px'
    // read the layout so the browser starts from the old width
    el.getBoundingClientRect()
    el.style.transition = ''
    el.style.width = to + 'px'
  }, [text])
}

function clearWidth (ev: TransitionEvent<globalThis.HTMLSpanElement>) {
  if (ev.target === ev.currentTarget && ev.propertyName === 'width') {
    ev.currentTarget.style.width = ''
  }
}

export default auto(function QmRunStatus ({ store }: { store: ClientStore }) {
  const chipRef = useRef<globalThis.HTMLSpanElement>(null)
  const run = store.runningQuickCommands[store.activeTabId]
  const progress = run ? `${Math.min(run.index + 1, run.total)}/${run.total}` : ''
  let waiting = ''
  if (run?.waitFor) {
    waiting = `${e('waitForText')} "${run.waitFor}"`
  } else if (run?.asking) {
    waiting = e('askForInput')
  }
  useWidthTransition(chipRef, run ? [run.name, progress, waiting, run.count].join('\n') : '')
  if (!run) {
    return null
  }
  return (
    <div className='terminal-footer-unit terminal-footer-qm-run'>
      <span
        className='qm-run-chip'
        ref={chipRef}
        onTransitionEnd={clearWidth}
        title={waiting ? `${run.name}: ${waiting}` : run.name}
      >
        <span className='qm-run-info'>
          <LoadingOutlined className='mg1r' />
          <span className='elli qm-run-name'>{run.name}</span>
          <span className='mg1l'>{progress}</span>
          {waiting ? <span key={waiting} className='mg1l elli qm-run-wait'>{waiting}</span> : null}
          {run.count > 1 ? <span className='mg1l'>+{run.count - 1}</span> : null}
        </span>
        <span
          className='pointer qm-run-stop'
          onClick={() => store.stopQuickCommand(store.activeTabId)}
        >
          <BorderOutlined className='mg1r' />
          {e('stop')}
        </span>
      </span>
    </div>
  )
})
