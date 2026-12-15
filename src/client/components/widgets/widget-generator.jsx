import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Space } from 'antd'
import { RobotOutlined } from '@ant-design/icons'
import ExternalLink from '../common/external-link'
import { getAIConfigsLabel, isAIDisabled } from '../../common/ai-feature'
import { appendMandatoryGuardrails } from '../ai/ai-guardrails'

const e = window.translate
export const generateLabel = 'Generate widget with AI'

export function WidgetContact () {
  return (
    <ExternalLink to='https://electerm.org/contact'>
      Just ask electerm author to create one for you
    </ExternalLink>
  )
}

async function generateWidget (description) {
  const config = window.store.activeAIConfig
  const role = `Create a self-contained electerm frontend widget. Return only one complete HTML document with a short <title>, inline CSS and vanilla JavaScript. No Markdown, remote resources, network calls, Node.js or external dependencies.
The widget runs in a resizable iframe. Use the host CSS variables --main, --text, --primary and --main-light with fallbacks. Use ${config.languageAI} for the UI.
The host injects window.electerm. If needed, await window.electerm.ready, then use getConfig() and updateConfig(patch) on window.electerm for widget settings or copy(text) on user click. These methods return promises. There is no backend. If the request needs one, explain the limitation in plain text instead of simulating results.`
  const result = await window.pre.runGlobalAsync(
    'AIchat', description, config.modelAI, appendMandatoryGuardrails(role),
    config.baseURLAI, config.apiPathAI, config.apiKeyAI, config.proxyAI,
    false, config.authHeaderNameAI
  )
  if (result?.error) throw new Error(result.error)
  const content = typeof result?.response === 'string' ? result.response : ''
  const html = content.trim()
    .replace(/^```(?:html)?\s*/i, '').replace(/\s*```$/, '').trim()
  if (!/^(?:<!doctype html>\s*)?<html\b/i.test(html) || !/<\/html>$/i.test(html)) {
    throw new Error('AI did not return a complete HTML widget. Try describing a self-contained browser tool.')
  }
  return html
}

function GeneratorForm ({ selection, afterInstall }) {
  const input = useRef(null)
  const [description, setDescription] = useState('')
  const [name, setName] = useState('')
  const [source, setSource] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reviewing = source !== null

  useEffect(() => {
    if (selection.generate) input.current?.focus()
  }, [selection])

  function cancelReview () {
    setSource(null)
    setError('')
  }

  async function submit () {
    setBusy(true)
    setError('')
    try {
      if (reviewing) {
        const result = await window.pre.runGlobalAsync('installGeneratedWidget', name, source)
        await afterInstall(result)
      } else {
        const html = await generateWidget(description.trim())
        setName(html.match(/<title>([^<]*)<\/title>/i)?.[1].trim() || '')
        setSource(html)
      }
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {reviewing
        ? (
          <>
            <Alert
              type='warning'
              showIcon
              title='Review the HTML and JavaScript before installing. The widget opens and runs as soon as you install it.'
            />
            <Input
              ref={input}
              aria-label={e('name')}
              placeholder={e('name')}
              value={name}
              disabled={busy}
              onChange={ev => setName(ev.target.value)}
            />
            <Input.TextArea
              aria-label='index.html'
              className='widget-source'
              rows={12}
              spellCheck={false}
              value={source}
              disabled={busy}
              onChange={ev => setSource(ev.target.value)}
            />
          </>
          )
        : (
          <>
            <div>Describe a widget that works entirely in this panel, such as a countdown timer or a JSON formatter.</div>
            <Alert type='info' showIcon title={e('aiSecurityNotice')} />
            <Input.TextArea
              ref={input}
              aria-label={e('description')}
              placeholder={e('description')}
              autoSize={{ minRows: 4, maxRows: 8 }}
              value={description}
              disabled={busy}
              onChange={ev => setDescription(ev.target.value)}
            />
          </>
          )}
      {error && <Alert type='error' showIcon title={error} />}
      <Space>
        {reviewing && (
          <Button disabled={busy} onClick={cancelReview}>
            {e('cancel')}
          </Button>
        )}
        <Button
          type='primary'
          loading={busy}
          disabled={reviewing ? !name.trim() || !source.trim() : !description.trim()}
          onClick={submit}
        >
          {e(reviewing ? 'install' : 'generate')}
        </Button>
      </Space>
    </>
  )
}

function Generator (props) {
  return (
    <div className='widget-generator'>
      <h3><RobotOutlined /> {generateLabel}</h3>
      {window.store.aiConfigMissing()
        ? (
          <div>
            <p>Set up an AI provider to generate a widget from a description.</p>
            <Button type='primary' onClick={() => window.store.toggleAIConfig()}>
              {getAIConfigsLabel()}
            </Button>
          </div>
          )
        : <GeneratorForm {...props} />}
    </div>
  )
}

export default function WidgetGenerator (props) {
  return (
    <div className='widget-control-empty'>
      <p>{e('selectWidgetToConfigure')}</p>
      {!isAIDisabled() && <Generator {...props} />}
      <WidgetContact />
    </div>
  )
}
