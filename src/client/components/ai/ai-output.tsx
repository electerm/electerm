import type { ComponentProps } from 'react'
import type { ChatEntry } from '../../store/ai-chat'
import ReactMarkdown, { type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { copy } from '../../common/clipboard'
import Link from '../common/external-link'
import MarkdownLink from '../common/markdown-link'
import { Popconfirm, Button, Alert } from 'antd'
import {
  CopyOutlined,
  PlayCircleOutlined,
  FlagOutlined,
  FlagFilled
} from '@ant-design/icons'
import getBrand from './get-brand'
import { findAIPreset, formatAIPresetLinkLabel, getAIPresets } from './ai-presets'
import CopyIcon from './copy-icon'

const e = window.translate

const enableAIFlag = !!(window.et && window.et.enableAIFlag)

export default function AIOutput ({ item, response }: { item: ChatEntry, response: string }) {
  const {
    baseURLAI,
    nameAI,
    modelAI
  } = item

  if (!response && !(item.flagged && enableAIFlag)) {
    return null
  }

  const { brand, brandUrl } = getBrand(baseURLAI)

  const renderCode = (props: ComponentProps<'code'> & ExtraProps) => {
    const { node, className = '', children, ...rest } = props
    const code = String(children).replace(/\n$/, '')
    const inline = !className.includes('language-')
    if (inline) {
      return (
        <code className={className} {...rest}>
          {children}
        </code>
      )
    }

    const copyToClipboard = () => {
      copy(code)
    }

    const runInTerminal = () => {
      // Filter out comments from the code before running
      const filteredCode = code
        .split('\n')
        .map(line => line.trim())
        .filter(line => {
          // Remove empty lines and comments
          if (!line) {
            return false
          }
          if (line.startsWith('#')) {
            return false
          }
          return true
        })
        .join('\n')

      if (filteredCode) {
        window.store.runCommandInTerminal(filteredCode)
      }
    }

    return (
      <div className='code-block'>
        <div className='code-block-actions alignright'>
          <CopyOutlined
            className='code-action-icon pointer iblock'
            onClick={copyToClipboard}
            title={e('copy')}
          />
          <PlayCircleOutlined
            className='code-action-icon pointer mg1l iblock'
            onClick={runInTerminal}
          />
        </div>
        <pre>
          <code className={className} {...rest}>
            {children}
          </code>
        </pre>
      </div>
    )
  }

  function handleToggleFlag () {
    window.store.updateAiHistoryEntry(item.id, { flagged: !item.flagged })
  }

  function renderFlag () {
    if (!enableAIFlag) {
      return null
    }
    return (
      <div className={'ai-stream-output-flag' + (item.flagged ? ' is-flagged' : '')}>
        <Popconfirm
          title={item.flagged ? 'Remove the harmful-info flag?' : 'Flag this as harmful info?'}
          okText='Confirm'
          cancelText='Cancel'
          onConfirm={handleToggleFlag}
        >
          <Button
            size='small'
            type='text'
            icon={item.flagged ? <FlagFilled /> : <FlagOutlined />}
            onClick={(evt) => evt.stopPropagation()}
          />
        </Popconfirm>
      </div>
    )
  }

  function renderBrand () {
    const preset = findAIPreset(baseURLAI, getAIPresets())
    const providerUrl = preset?.siteUrl || brandUrl
    const providerName = brand || preset?.nameAI
    if (!providerUrl || !providerName) {
      return null
    }
    const nameLabel = nameAI || modelAI
    const label = formatAIPresetLinkLabel(
      nameLabel ? `${providerName} · ${nameLabel}` : providerName,
      preset
    )
    return (
      <Link className='ai-answer-provider' to={providerUrl}>{label}</Link>
    )
  }

  // remark-gfm: react-markdown only does CommonMark by default, so GFM tables
  // (and strikethrough / task lists / autolinks) arrive as literal text.
  // Styling for the resulting table lives in ai.styl.
  //
  // `a`: an AI answer is untrusted content, and a bare anchor click would load
  // the target into this window, preload bridge included. MarkdownLink keeps
  // external links going to the system browser and everything else inert.
  const mdProps = {
    children: response,
    remarkPlugins: [remarkGfm],
    components: {
      code: renderCode,
      a: MarkdownLink
    }
  }

  return (
    <div className='ai-stream-output'>
      {item.flagged && enableAIFlag
        ? <Alert type='warning' title='user flagged as harmful info' />
        : <div className='ai-answer-text'><ReactMarkdown {...mdProps} /></div>}
      <div className='ai-output-actions'>
        {!(item.flagged && enableAIFlag) && (
          <>
            <CopyIcon text={response} />
            {renderBrand()}
          </>
        )}
        {renderFlag()}
      </div>
    </div>
  )
}
