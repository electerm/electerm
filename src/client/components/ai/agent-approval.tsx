import { useLayoutEffect } from 'react'
import { Checkbox, Modal } from 'antd'
import { refsStatic } from '../common/ref'
import { redactCredential } from './agent-redaction'
import './agent-tool-pre.styl'

const refKey = 'agentApproval'
const e = window.translate

type Decision = 'deny' | 'once' | 'remember'
interface ApprovalRequest {
  name: string
  args: Record<string, unknown>
  allowRemember: boolean
  signal: globalThis.AbortSignal
}
export type ConfirmAgentTool = (request: ApprovalRequest) => Promise<Decision>
type Details = Omit<ApprovalRequest, 'signal'> & { onRemember(checked: boolean): void }

// Keep shell text readable while exposing control characters that could
// change what the terminal receives or reorder what the reviewer sees.
function visibleText (text: string) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ch =>
    ch === '\n' ? ch : `\\u{${ch.codePointAt(0)?.toString(16)}}`
  )
}

function ApprovalDetails ({ name, args, allowRemember, onRemember }: Details) {
  const { command, ...rest } = args
  const hasCommand = typeof command === 'string'
  const details = hasCommand ? rest : args
  const target = name === 'open_bookmark' || name === 'edit_bookmark'
    ? window.store.bookmarks.find(b => b.id === args.id)
    : args.tabId ? window.store.tabs.find(t => t.id === args.tabId) : undefined
  const endpoint = target && (target.host || redactCredential('url', target.url) || target.path)
  const destination = target && [redactCredential('title', target.title), endpoint].filter(Boolean).join(' · ')
  return (
    <>
      <p><code>{visibleText(name)}</code></p>
      {destination && <p className='wordbreak'>{visibleText(destination)}</p>}
      {hasCommand && (
        <>
          <div>{e('command')}</div>
          <pre className='agent-tool-pre'>{visibleText(command)}</pre>
        </>
      )}
      {Object.keys(details).length > 0 && (
        <pre className='agent-tool-pre mg1t'>{visibleText(JSON.stringify(details, redactCredential, 2))}</pre>
      )}
      {allowRemember && (
        <Checkbox className='mg1t' onChange={evt => onRemember(evt.target.checked)}>
          {e('agentAlwaysAllowCommand')}
        </Checkbox>
      )}
    </>
  )
}

export function requestAgentApproval (request: ApprovalRequest): Promise<Decision> {
  const confirm = refsStatic.get(refKey)
  return confirm ? confirm(request) : Promise.resolve('deny')
}

export function AgentApproval () {
  const [modal, contextHolder] = Modal.useModal()
  useLayoutEffect(() => {
    let dismissPending: (() => void) | null = null
    refsStatic.add(refKey, ({ name, args, allowRemember, signal }) => new Promise<Decision>(resolve => {
      dismissPending?.()
      if (signal?.aborted) {
        resolve('deny')
        return
      }
      let remember = false
      function finish (answer: Decision) {
        signal?.removeEventListener('abort', dismiss)
        if (dismissPending === dismiss) dismissPending = null
        resolve(answer)
      }
      function dismiss () {
        finish('deny')
        dialog.destroy()
      }
      const dialog = modal.confirm({
        className: 'agent-approval-modal',
        title: `Agent · ${e('permission')}`,
        content: (
          <ApprovalDetails
            name={name}
            args={args}
            allowRemember={allowRemember}
            onRemember={checked => { remember = checked }}
          />
        ),
        width: 520,
        okText: e('ok'),
        cancelText: e('cancel'),
        focusable: { autoFocusButton: 'cancel' },
        onOk: () => finish(remember ? 'remember' : 'once'),
        onCancel: () => finish('deny'),
        afterClose: () => finish('deny')
      })
      dismissPending = dismiss
      signal?.addEventListener('abort', dismiss)
    }))
    return () => {
      refsStatic.remove(refKey)
      dismissPending?.()
    }
  }, [modal])
  return contextHolder
}
