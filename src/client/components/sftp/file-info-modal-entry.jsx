import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { refsStatic } from '../common/ref'
import LazyBoundary from '../common/lazy-boundary'

export default function FileInfoModalEntry () {
  const [Modal, setModal] = useState(null)
  const pending = useRef(null)
  const instance = useRef(null)

  useLayoutEffect(() => {
    // Keep only the latest request while the first import is in flight.
    function open (request) {
      if (instance.current) return request(instance.current)
      pending.current = request
      setModal(current => current || lazy(() => import('./file-info-modal')))
    }
    refsStatic.add('file-modal', {
      showFileInfoModal: (...args) => open(modal => modal.showFileInfoModal(...args)),
      showFileModeModal: (...args) => open(modal => modal.showFileModeModal(...args))
    })
    return () => refsStatic.remove('file-modal')
  }, [])

  function attach (modal) {
    instance.current = modal
    if (modal && pending.current) {
      const request = pending.current
      pending.current = null
      request(modal)
    }
  }

  function reset () {
    pending.current = null
    setModal(null)
  }

  if (!Modal) return null
  return (
    <LazyBoundary onError={reset}>
      <Suspense fallback={null}>
        <Modal ref={attach} />
      </Suspense>
    </LazyBoundary>
  )
}
