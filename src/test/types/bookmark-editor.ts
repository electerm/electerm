import { createElement } from 'react'
import type { BookmarkEditorProps, BookmarkForm } from '../../client/types/bookmark-form'
import type { FieldContext } from '../../client/components/bookmark-form/common/fields'
import { renderFormItem } from '../../client/components/bookmark-form/common/fields'
import BookmarkEditor from '../../client/components/bookmark-form'
import renderForm from '../../client/components/bookmark-form/render-form'
import sessions from '../../client/components/bookmark-form/config/session-config'
import { selectedAuthType } from '../../client/components/bookmark-form/common/ssh-auth-type-selector'

declare const props: BookmarkEditorProps
declare const context: FieldContext
declare const form: BookmarkForm
createElement(BookmarkEditor, { ...props, formData: { id: 7, type: 'ssh', connectionHoppings: [{ bookmarkId: 1 }] } })
renderForm('ssh', props, current => current?.getFieldsValue().host?.trim())
renderFormItem({ type: 'sshHostSelector', name: 'host' }, sessions.ssh.layout, form, context)
selectedAuthType('profiles') satisfies 'password' | 'privateKey' | 'profiles' | undefined
// @ts-expect-error The editor only mounts for the bookmark tab.
createElement(BookmarkEditor, { ...props, type: 'profiles' })
// @ts-expect-error Other protocols cannot share the SSH form instance by arbitrary key.
renderForm('unknown', props, () => {})
// @ts-expect-error Host controls only bind to the host field.
renderFormItem({ type: 'sshHostSelector', name: 'port' }, sessions.ssh.layout, form, context)
// @ts-expect-error A form unmount also invokes onForm with null.
renderForm('local', props, (current: BookmarkForm) => current.resetFields())
