import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Input, Button, Flex, Tabs } from 'antd'
import {
  ArrowUpOutlined,
  ArrowDownOutlined,
  SearchOutlined,
  CopyOutlined
} from '@ant-design/icons'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { copy } from '../../common/clipboard'
import { escapeRegExp } from 'lodash-es'
import MarkdownLink from '../common/markdown-link'
import './simple-editor.styl'

const e = window.translate

const markdownExtRe = /\.(md|markdown|mdown|mkdn|mkd)$/i

/**
 * whether a file path is a markdown file, in which case the editor
 * offers a preview tab next to the plain text one
 */
export function isMarkdownFile (path?: string) {
  return markdownExtRe.test(path || '')
}

interface Props {
  value?: string
  path?: string
  onChange?: React.ChangeEventHandler<globalThis.HTMLTextAreaElement>
}

function findMatches (text: string, keyword: string) {
  const matches: { start: number, end: number }[] = []
  if (!keyword) return matches
  const regex = new RegExp(escapeRegExp(keyword), 'gi')
  let match
  while ((match = regex.exec(text)) !== null) {
    matches.push({ start: match.index, end: match.index + keyword.length })
  }
  return matches
}

export default function SimpleEditor (props: Props) {
  const [searchKeyword, setSearchKeyword] = useState('')
  const occurrences = useMemo(
    () => findMatches(props.value || '', searchKeyword),
    [props.value, searchKeyword]
  )
  const [matchIndex, setCurrentMatch] = useState(0)
  const currentMatch = Math.min(matchIndex, occurrences.length - 1)
  const [isNavigating, setIsNavigating] = useState(false)
  const [activeTab, setActiveTab] = useState('edit')
  const editorRef = useRef<React.ComponentRef<typeof Input.TextArea>>(null)
  const markdown = isMarkdownFile(props.path)

  // the same editor instance is reused for the next file, always start on edit
  useEffect(() => {
    setActiveTab('edit')
  }, [props.path])

  // When currentMatch changes, highlight the match in textarea
  useEffect(() => {
    // Only process navigation when explicitly triggered (not when text changes)
    if (!isNavigating) {
      return
    }

    if (currentMatch >= 0 && occurrences.length > 0) {
      const match = occurrences[currentMatch]
      const textarea = editorRef.current?.resizableTextArea?.textArea
      if (match && textarea) {
        // Set selection range to select the matched text
        textarea.setSelectionRange(match.start, match.end)

        // Focus the textarea when explicitly navigating to show highlight
        textarea.focus()

        // Scroll to the selection position
        // Use setTimeout to ensure the selection is rendered before scrolling
        setTimeout(() => {
          const textBeforeSelection = (props.value || '').substring(0, match.start)
          const lineBreaks = textBeforeSelection.split('\n').length - 1

          // Estimate the scroll position
          const lineHeight = parseInt(window.getComputedStyle(textarea).lineHeight) || 20
          const scrollPosition = lineHeight * lineBreaks

          // Scroll to center the match, but ensure we can scroll to the bottom
          const targetScroll = scrollPosition - textarea.clientHeight / 2
          const maxScroll = textarea.scrollHeight - textarea.clientHeight

          textarea.scrollTop = Math.max(0, Math.min(targetScroll, maxScroll))
        }, 0)
      }
    }
    // Reset navigating flag after using it
    setIsNavigating(false)
  }, [isNavigating, currentMatch, occurrences])

  // Editing changes the result count without moving focus back to the text.
  useEffect(() => {
    setCurrentMatch(0)
  }, [searchKeyword])

  const copyEditorContent = () => {
    copy(props.value || '')
  }

  const handleSearch = (event: string | React.KeyboardEvent<globalThis.HTMLInputElement>) => {
    if (typeof event !== 'string') {
      event.stopPropagation()
      event.preventDefault()
    }
    goToNextMatch()
  }

  function handleChange (e: React.ChangeEvent<globalThis.HTMLInputElement>) {
    setSearchKeyword(e.target.value)
  }

  // Navigate to next match
  const goToNextMatch = () => {
    setIsNavigating(true)
    if (currentMatch < occurrences.length - 1) {
      setCurrentMatch(currentMatch + 1)
    } else {
      setCurrentMatch(0) // Loop back to first match
    }
  }

  // Navigate to previous match
  const goToPrevMatch = () => {
    setIsNavigating(true)
    if (currentMatch > 0) {
      setCurrentMatch(currentMatch - 1)
    } else {
      setCurrentMatch(occurrences.length - 1) // Loop to last match
    }
  }

  // Render navigation buttons for search results
  const renderNavigationButtons = () => {
    if (occurrences.length === 0) {
      return null
    }
    return (
      <>
        <Button onClick={goToPrevMatch}>
          <ArrowUpOutlined />
        </Button>
        <Button onClick={goToNextMatch}>
          <ArrowDownOutlined />
        </Button>
      </>
    )
  }

  // Render search results counter
  const renderSearchCounter = () => {
    return occurrences.length
      ? `${currentMatch + 1}/${occurrences.length}`
      : '0/0'
  }

  function renderAfter () {
    return (
      <>
        <b className='pd1x'>{renderSearchCounter()}</b>
        {renderNavigationButtons()}
      </>
    )
  }

  const editPane = (
    <div className='simple-editor-edit'>
      <Flex className='simple-editor-search mg1b' justify='space-between'>
        <Input.Search
          value={searchKeyword}
          onChange={handleChange}
          placeholder='Search in text...'
          allowClear
          enterButton={<SearchOutlined />}
          onSearch={handleSearch}
          onPressEnter={handleSearch}
          suffix={renderAfter()}
          style={{ width: 'auto' }}
        />
        <Button
          onClick={copyEditorContent}
          className='mg3l'
        >
          <CopyOutlined />
        </Button>
      </Flex>
      <Input.TextArea
        ref={editorRef}
        value={props.value}
        onChange={props.onChange}
        rows={20}
      />
    </div>
  )

  // plain text: nothing to preview
  if (!markdown) {
    return (
      <div className='simple-editor'>
        {editPane}
      </div>
    )
  }

  const previewPane = (
    <div className='simple-editor-preview'>
      {/* only parsed while visible: an inactive pane stays mounted, and
          re-rendering a large markdown document on every keystroke in the
          edit tab is not a cost worth paying for something nobody sees */}
      {activeTab === 'preview' && (
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{ a: MarkdownLink }}
        >
          {props.value || ''}
        </ReactMarkdown>
      )}
    </div>
  )

  return (
    <div className='simple-editor'>
      <Tabs
        classNames={{
          root: 'simple-editor-tabs',
          body: 'simple-editor-tabs-body',
          content: 'simple-editor-tab'
        }}
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'edit', label: e('edit'), children: editPane },
          { key: 'preview', label: e('preview'), children: previewPane }
        ]}
      />
    </div>
  )
}
