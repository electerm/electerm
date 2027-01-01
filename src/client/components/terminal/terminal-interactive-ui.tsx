/**
 * terminal interactive UI - renders a single interactive event modal
 */

import { useState } from 'react'
import { Form, Button, Checkbox } from 'antd'
import type { PromptOptions } from '../../common/credential-provider-utils'
import { getBookmarkPasswordRequest, type Login } from '../../common/bookmark-password.ts'
import Modal from '../common/modal'
import InputAutoFocus from '../common/input-auto-focus'

const e = window.translate
const FormItem = Form.Item

interface InteractiveOptions extends PromptOptions {
  bookmarkPasswordRequest?: string
  bookmarkUsername?: string
  discoverSshKeysWithPassword?: boolean
  confirmResult?: string
  instructions?: string | readonly string[]
  prompts: { prompt: string, echo?: boolean }[]
  submitText?: string
  cancelText?: string
}

export interface InteractivePrompt {
  id: string
  tabId?: string
  options: InteractiveOptions
}

export interface PromptAnswer {
  id: string
  results: string[]
}

type Answers = Record<string, string>

export default function TermInteractiveUI ({
  opts,
  onSend,
  onClose
}: {
  opts: InteractivePrompt
  onSend(answer: PromptAnswer): void
  onClose(): void
}) {
  const [form] = Form.useForm<Answers>()
  const [savePassword, setSavePassword] = useState(false)
  // SSH keyboard-interactive can supply one note for the entire prompt.
  const notes = opts.options.instructions
  const instructions = typeof notes === 'string' ? [notes] : notes || []
  const bookmark = getBookmarkPasswordRequest(opts.options.bookmarkPasswordRequest)

  function onCancel () {
    onSend({
      id: opts.id,
      results: []
    })
    onClose()
  }
  function onOk () {
    form.submit()
  }
  function onConfirm () {
    onSend({
      id: opts.id,
      results: [opts.options.confirmResult || 'yes']
    })
    onClose()
  }
  function onIgnore () {
    onSend({
      id: opts.id,
      results: Object.keys(opts.options.prompts).map(() => '')
    })
    onClose()
  }
  function onFinish (res: Answers) {
    if (savePassword && bookmark && opts.options.bookmarkUsername && res.item0) {
      const login: Login = { username: opts.options.bookmarkUsername, password: res.item0 }
      if (opts.options.discoverSshKeysWithPassword) login.discoverSshKeysWithPassword = true
      bookmark.answers.set(opts.id, login)
    }
    onSend({
      id: opts.id,
      results: Object.values(res)
    })
    onClose()
  }
  function renderFormItem (pro: InteractiveOptions['prompts'][number], i: number) {
    const {
      prompt,
      echo
    } = pro
    const note = instructions[i]
    const type = echo
      ? 'input'
      : 'password'
    return (
      <FormItem
        key={prompt + i}
        label={prompt}
        rules={[{
          required: true, message: 'required'
        }]}
      >
        <div>
          <pre>{note}</pre>
        </div>
        <FormItem noStyle name={'item' + i}>
          <InputAutoFocus
            type={type}
            placeholder={note}
          />
        </FormItem>
      </FormItem>
    )
  }
  function renderConfirmBody () {
    return (
      <div>
        {
          instructions.map((note, index) => {
            return <pre key={note + index}>{note}</pre>
          })
        }
        <FormItem>
          <Button
            type='primary'
            onClick={onConfirm}
          >
            {opts.options.submitText || e('save')}
          </Button>
          <Button
            className='mg1l'
            onClick={onCancel}
          >
            {opts.options.cancelText || e('cancel')}
          </Button>
        </FormItem>
      </div>
    )
  }
  const props = {
    maskClosable: false,
    okText: e('submit'),
    onCancel,
    onOk,
    closable: false,
    open: true,
    title: opts.options?.name || '?',
    footer: null
  }
  return (
    <Modal
      {...props}
    >
      {
        opts.options?.mode === 'confirm'
          ? renderConfirmBody()
          : (
            <Form
              form={form}
              layout='vertical'
              onFinish={onFinish}
            >
              {
                opts.options.prompts.map(renderFormItem)
              }
              {bookmark && (
                <FormItem>
                  <Checkbox checked={savePassword} onChange={event => setSavePassword(event.target.checked)}>
                    {bookmark.username
                      ? e('savePassword')
                      : `${e('save')} ${e('username')} (${opts.options.bookmarkUsername}) + ${e('password')}`}
                    {' '}({e('bookmarks')} / {bookmark.title})
                  </Checkbox>
                </FormItem>
              )}
              <FormItem>
                <Button
                  type='primary'
                  htmlType='submit'
                >
                  {e('submit')}
                </Button>
                <Button
                  type='dashed'
                  className='mg1l'
                  onClick={onIgnore}
                >
                  {e('ignore')}
                </Button>
                <Button
                  className='mg1l'
                  onClick={onCancel}
                >
                  {e('cancel')}
                </Button>
              </FormItem>
            </Form>
            )
      }
    </Modal>
  )
}
