import { createElement, type ComponentProps } from 'react'
import Drawer from '../../client/components/common/drawer.tsx'
import LazyBoundary, { PanelSuspense } from '../../client/components/common/lazy-boundary.tsx'
import message from '../../client/components/common/message.tsx'
import Modal from '../../client/components/common/modal.tsx'
import MultiSelectModal from '../../client/components/common/multi-select-modal.tsx'
import { notification } from '../../client/components/common/notification.tsx'

const content = createElement('strong', null, 'Open bookmarks?')
const modal = Modal.confirm({ content, nativeDialog: true, focusCancel: true, cancelText: null })
modal.update({ title: 'Ready', onOk: () => modal.destroy() })
// @ts-expect-error The dialog calls the callback without an event.
modal.update({ onOk: (event: MouseEvent) => event.preventDefault() })
// @ts-expect-error Only declarative dialogs take an open flag.
Modal.info({ open: true })

const toast = message.warning({ key: 'sync', content, duration: 0, onClose: modal.destroy })
toast.id satisfies string
toast.destroy()
message.info(content, 2)
// @ts-expect-error Unknown duration options would silently fall back to the default.
message.success({ content: 'Copied', duation: 2 })
// @ts-expect-error Only the four supported message icons can be selected.
message.info({ content, type: 'loading' })

notification.error({ message: content, description: ['a', 'b'], duration: 0 })
notification.destroy('sync')
// @ts-expect-error Notification timeouts use numeric seconds.
notification.info({ duration: '3s' })

const picker = createElement(MultiSelectModal, { open: true, onClose: modal.destroy })
const panelProps = { children: picker, fallback: 'Loading' } satisfies ComponentProps<typeof PanelSuspense>
const panel = createElement(PanelSuspense, panelProps)
const boundary = { children: panel, onError: window.store.onError } satisfies ComponentProps<typeof LazyBoundary>
createElement(LazyBoundary, boundary)
const drawer = { open: true, placement: 'left', size: '50%', children: panel } satisfies ComponentProps<typeof Drawer>
// @ts-expect-error Drawers only attach to the left or right edge.
createElement(Drawer, { ...drawer, placement: 'top' })
