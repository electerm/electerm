/**
 * Simple modal component without animation
 * Replaces antd Modal for better performance
 */

import { CloseOutlined } from '@ant-design/icons'
import { ConfigProvider } from 'antd'
import classnames from 'classnames'
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './modal.styl'

interface ModalProps {
  open: boolean
  title?: ReactNode
  width?: number | string
  zIndex?: number
  className?: string
  wrapClassName?: string
  children?: ReactNode
  footer?: ReactNode
  nativeDialog?: boolean
  focusCancel?: boolean
  maskClosable?: boolean
  onCancel?: () => void
}

interface ModalOptions extends Omit<ModalProps, 'open' | 'children' | 'footer'> {
  content?: ReactNode
  okText?: ReactNode
  cancelText?: ReactNode
  onOk?: () => void
  // Legacy options still passed by the database upgrade dialog.
  keyboard?: boolean
  okButtonProps?: { style?: CSSProperties }
}

// The imperative dialogs below render into a root of their own, which inherits
// no context from the app's ConfigProvider. Anything antd that a caller puts in
// `content` (an Alert, a Space) would then fall back to the light theme inside
// a dark dialog, so the root gets the same theme the app itself is using.
function themed (node: ReactNode) {
  let theme
  try {
    theme = window.store && window.store.uiThemeConfig
  } catch (err) {
    // a dialog that fails to render is far worse than an unthemed one
    console.error('modal theme lookup error', err)
  }
  return theme ? <ConfigProvider theme={theme}>{node}</ConfigProvider> : node
}

function isEmptyNode (node: ReactNode): boolean {
  if (node === null || node === undefined || node === false || node === '') {
    return true
  }
  if (Array.isArray(node)) {
    return node.every(isEmptyNode)
  }
  return false
}

export default function Modal (props: ModalProps) {
  const {
    open,
    title,
    width = 520,
    zIndex = 1000,
    className,
    wrapClassName,
    children,
    footer,
    nativeDialog = false,
    focusCancel = false,
    maskClosable = true,
    onCancel
  } = props

  const hasBody = !isEmptyNode(children)
  const hasFooter = !isEmptyNode(footer)
  const dialog = useRef<globalThis.HTMLDialogElement>(null)

  // Keep the terminal inert until the dialog closes, even if it tries to
  // reclaim focus. close() restores the element focused before showModal().
  useLayoutEffect(() => {
    if (!open || !nativeDialog) return
    const node = dialog.current
    if (!node) return
    node.showModal()
    node.querySelector<globalThis.HTMLButtonElement>(focusCancel ? '.custom-modal-cancel-btn' : '.custom-modal-ok-btn')?.focus()
    return () => node.close()
  }, [open, nativeDialog, focusCancel])

  function handleMaskClick (e: MouseEvent) {
    if (e.target === e.currentTarget && maskClosable && onCancel) {
      onCancel()
    }
  }

  function handleClose () {
    if (onCancel) {
      onCancel()
    }
  }

  // Declared before the `!open` early return on purpose: a hook after it would
  // run on the open render but not on the closed one, and React refuses that
  // ("Rendered more hooks than during the previous render") the first time a
  // caller flips `open` from false to true.
  useEffect(() => {
    if (!open || nativeDialog) return

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      // A focused Ant Design dialog handles its own Cancel/OK shortcuts.
      // Do not also act on a custom modal behind it (e.g. during auto-sync).
      if (e.target instanceof window.Element && e.target.closest('.ant-modal')) return
      if (e.key === 'Escape') {
        if (onCancel) {
          onCancel()
          e.preventDefault()
        }
      } else if ((e.key === 'Enter' || e.key === ' ')) {
        // For confirm, Enter/Space confirms
        const okBtn = document.querySelector<globalThis.HTMLButtonElement>('.custom-modal-ok-btn')
        if (okBtn) {
          okBtn.click()
          e.preventDefault()
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, onCancel, nativeDialog])

  if (!open) {
    return null
  }

  const modalStyle = {
    zIndex
  }

  const contentStyle = {
    width: typeof width === 'number' ? `${width}px` : width
  }

  const cls = classnames(
    'custom-modal-wrap',
    wrapClassName,
    className
  )

  const contentCls = classnames(
    'custom-modal-content',
    hasBody ? 'has-body' : 'no-body'
  )

  const content = (
    <>
      <div
        className='custom-modal-mask'
        onClick={handleMaskClick}
      />
      <div className='custom-modal-container' onClick={handleMaskClick}>
        <div
          className={contentCls}
          style={contentStyle}
        >
          {title && (
            <div className='custom-modal-header'>
              <div className='custom-modal-title'>{title}</div>
              <button
                type='button'
                className='custom-modal-close'
                onClick={handleClose}
              >
                <CloseOutlined />
              </button>
            </div>
          )}
          {hasBody && (
            <div className='custom-modal-body'>
              {children}
            </div>
          )}
          {hasFooter && (
            <div className='custom-modal-footer'>
              {footer}
            </div>
          )}
        </div>
      </div>
    </>
  )

  if (!nativeDialog) {
    return <div className={cls} style={modalStyle}>{content}</div>
  }
  return (
    <dialog
      ref={dialog}
      className={cls}
      style={modalStyle}
      onKeyDown={e => e.stopPropagation()}
      onCancel={handleClose}
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {content}
    </dialog>
  )
}

Modal.displayName = 'Modal'

function createModalInstance (type: 'info' | 'confirm', options: ModalOptions) {
  const {
    title,
    content,
    okText = 'OK',
    cancelText = 'Cancel',
    onOk,
    onCancel,
    ...rest
  } = options

  const container = document.createElement('div')
  document.body.appendChild(container)

  const root = createRoot(container)

  const destroy = () => {
    if (root && container && container.parentNode) {
      root.unmount()
      document.body.removeChild(container)
    }
  }

  const handleOk = () => {
    if (onOk) {
      onOk()
    }
    destroy()
  }

  const handleCancel = () => {
    if (onCancel) {
      onCancel()
    }
    destroy()
  }

  // a confirm gets its own cancel button, unless the caller passes
  // `cancelText: null` and wants its body buttons to be the only actions
  const hasCancel = type === 'confirm' && cancelText !== null

  const footer = (
    <div className='custom-modal-footer-buttons'>
      {hasCancel && (
        <button
          type='button'
          className='custom-modal-cancel-btn'
          onClick={handleCancel}
        >
          {cancelText}
        </button>
      )}
      <button
        type='button'
        className='custom-modal-ok-btn'
        onClick={handleOk}
      >
        {okText}
      </button>
    </div>
  )

  const modalProps = {
    ...rest,
    title,
    open: true,
    // Esc, the close button and the mask are all a cancel: a caller that
    // waits for one (a dialog holding a connection) has to hear about it even
    // when the dialog shows no cancel button of its own
    onCancel: hasCancel || onCancel ? handleCancel : destroy,
    footer,
    children: content
  }

  root.render(themed(<Modal {...modalProps} />))

  const update = (newOptions: ModalOptions) => {
    const updatedOptions = { ...options, ...newOptions }
    const {
      title: newTitle,
      content: newContent,
      okText: newOkText = 'OK',
      cancelText: newCancelText = 'Cancel',
      onOk: newOnOk,
      onCancel: newOnCancel,
      ...newRest
    } = updatedOptions

    const newHandleOk = () => {
      if (newOnOk) {
        newOnOk()
      }
      destroy()
    }

    const newHandleCancel = () => {
      if (newOnCancel) {
        newOnCancel()
      }
      destroy()
    }

    const newFooter = (
      <div className='custom-modal-footer-buttons'>
        {hasCancel && (
          <button
            type='button'
            className='custom-modal-cancel-btn'
            onClick={newHandleCancel}
          >
            {newCancelText}
          </button>
        )}
        <button
          type='button'
          className='custom-modal-ok-btn'
          onClick={newHandleOk}
        >
          {newOkText}
        </button>
      </div>
    )

    const newModalProps = {
      ...newRest,
      title: newTitle,
      open: true,
      onCancel: hasCancel || newOnCancel ? newHandleCancel : destroy,
      footer: newFooter,
      children: newContent
    }

    root.render(themed(<Modal {...newModalProps} />))
  }

  return {
    destroy,
    update
  }
}

Modal.info = (options: ModalOptions) => {
  return createModalInstance('info', options)
}

Modal.confirm = (options: ModalOptions) => {
  return createModalInstance('confirm', options)
}
