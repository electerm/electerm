import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { filesRef, refsStatic } from '../common/ref'
import LazyBoundary from '../common/lazy-boundary'
import modalLoader from '../common/modal-loader'

const loadFileInfo = modalLoader('file-info-modal', () => import('./file-info-modal'))

export default function FileInfoModalEntry () {
  const [Modal, setModal] = useState(null)
  const pending = useRef(null)
  const instance = useRef(null)

  useLayoutEffect(() => {
    // Keep only the latest request while the first import is in flight.
    function open (fileId, request) {
      if (instance.current) return request(instance.current)
      // Navigation or scrolling can unmount the row before the chunk arrives.
      // Only the original row can apply the requested permission change.
      const row = filesRef.get(fileId)
      pending.current = modal => {
        if (row && filesRef.get(fileId) === row) request(modal)
      }
      setModal(current => current || lazy(loadFileInfo))
    }
    refsStatic.add('file-modal', {
      showFileInfoModal: (data, sftp) => open('file-' + data.file.id, modal => modal.showFileInfoModal(data, sftp)),
      showFileModeModal: (data, file, fileId) => open(fileId, modal => modal.showFileModeModal(data, file, fileId))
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
