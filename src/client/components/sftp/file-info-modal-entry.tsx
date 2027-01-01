import type FileMode from './file-info-modal'
import { type LazyExoticComponent, lazy, useLayoutEffect, useRef, useState } from 'react'
import { filesRef, refsStatic } from '../common/ref'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'

type Request = (modal: FileMode) => void

type ModalComponent = LazyExoticComponent<typeof FileMode> | null

export default function FileInfoModalEntry () {
  const [Modal, setModal] = useState<ModalComponent>(null)
  const pending = useRef<Request | null>(null)
  const instance = useRef<FileMode | null>(null)

  useLayoutEffect(() => {
    // Keep only the latest request while the first import is in flight.
    function open (fileId: string, request: Request) {
      if (instance.current) return request(instance.current)
      // Navigation or scrolling can unmount the row before the chunk arrives.
      // Only the original row can apply the requested permission change.
      const row = filesRef.get(fileId)
      pending.current = modal => {
        if (row && filesRef.get(fileId) === row) request(modal)
      }
      setModal((current: ModalComponent) => current || lazy(() => import('./file-info-modal')))
    }
    refsStatic.add('file-modal', {
      showFileInfoModal: (data, sftp) => open('file-' + data.file.id, modal => modal.showFileInfoModal(data, sftp)),
      showFileModeModal: (data, file, fileId) => open(fileId, modal => modal.showFileModeModal(data, file, fileId))
    })
    return () => refsStatic.remove('file-modal')
  }, [])

  function attach (modal: FileMode | null) {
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
      <PanelSuspense>
        <Modal ref={attach} />
      </PanelSuspense>
    </LazyBoundary>
  )
}
