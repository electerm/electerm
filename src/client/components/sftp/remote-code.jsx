import { useEffect, useRef, useState } from 'react'
import { auto } from 'manate/react'
import { Button } from 'antd'
import {
  DownloadOutlined, LockOutlined, CheckCircleOutlined, CopyOutlined, EyeOutlined, FileTextOutlined,
  SaveOutlined, SearchOutlined, RollbackOutlined
} from '@ant-design/icons'
import { basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { openSearchPanel } from '@codemirror/search'
import { oneDark } from '@codemirror/theme-one-dark'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import MarkdownLink from '../common/markdown-link'
import { copy } from '../../common/clipboard'
import isColorDark from '../../common/is-color-dark'
import { isMarkdownFile } from '../text-editor/simple-editor'

const e = window.translate
const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
const plain = zh ? '纯文本' : 'Plain text'
const syntax = new Compartment()
const palette = new Compartment()
const wrapping = new Compartment()

function detect (name, text) {
  const find = language => LanguageDescription.matchLanguageName(languages, language, false)
  if (/^(?:\.env(?:\..*)?|.*\.(?:conf|cfg|env))$/i.test(name) && !/nginx/i.test(name)) return find('ini')
  if (/^(?:\.bashrc|\.zshrc|\.profile|\.bash_profile|.*\.zsh)$/i.test(name)) return find('shell')
  if (/^Dockerfile(?:\.|$)/i.test(name)) return find('Dockerfile')
  const match = LanguageDescription.matchFilename(languages, name) || LanguageDescription.matchFilename(languages, name.toLowerCase())
  if (match) return match
  const interpreter = text.match(/^#![^\n]*\b(bash|sh|zsh|python3?|node)\b/)?.[1]
  if (interpreter) return find(interpreter === 'node' ? 'javascript' : interpreter.replace('python3', 'python'))
}

function Tool ({ icon, title, action, pressed }) {
  return <Button type='text' size='small' icon={icon} aria-label={title} title={title} aria-pressed={pressed} onClick={() => action()} />
}

// A tab owns its EditorView, including its selection, scroll position and undo
// history. Saving updates the snapshot without replacing the live document.
export default auto(function RemoteCode ({ doc, stale, active, onChange, onSave }) {
  const parent = useRef(null)
  const view = useRef(null)
  const [position, setPosition] = useState([1, 1])
  const [language, setLanguage] = useState(plain)
  const [preview, setPreview] = useState(false)
  const [wrap, setWrap] = useState(false)
  const dark = isColorDark(window.store.getUiThemeConfig().main)
  const { name, path, text, saved, crlf, saving, readOnly, bytes } = doc
  const dirty = text !== saved

  useEffect(() => {
    const editor = new EditorView({
      parent: parent.current,
      doc: text,
      extensions: [
        basicSetup,
        readOnly
          ? [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0', 'aria-readonly': 'true' })]
          : keymap.of([indentWithTab]),
        EditorState.tabSize.of(4),
        zh
          ? EditorState.phrases.of({
            Find: '查找',
            Replace: '替换',
            next: '下一个',
            previous: '上一个',
            all: '全部',
            'match case': '区分大小写',
            regexp: '正则',
            'by word': '全词',
            replace: '替换',
            'replace all': '全部替换',
            close: '关闭',
            'Fold line': '折叠行',
            'Unfold line': '展开行'
          })
          : [],
        EditorView.contentAttributes.of({ 'aria-label': name, spellcheck: 'false' }),
        syntax.of([]),
        palette.of(dark ? oneDark : []),
        wrapping.of([]),
        EditorView.updateListener.of(update => {
          if (update.docChanged) onChange(update.state.doc.toString())
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head
            const line = update.state.doc.lineAt(head)
            setPosition([line.number, head - line.from + 1])
          }
        })
      ]
    })
    view.current = editor
    const mode = readOnly ? null : detect(name, text)
    mode?.load().then(extension => {
      if (view.current !== editor) return
      editor.dispatch({ effects: syntax.reconfigure(extension) })
      setLanguage(mode.name)
    }).catch(() => {
      if (view.current === editor) setLanguage(plain)
    })
    return () => {
      view.current = null
      editor.destroy()
    }
  }, [])

  useEffect(() => {
    if (view.current.state.facet(EditorView.darkTheme) !== dark) {
      view.current.dispatch({ effects: palette.reconfigure(dark ? oneDark : []) })
    }
  }, [dark])

  useEffect(() => {
    view.current.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) })
  }, [wrap])

  useEffect(() => {
    if (active && !preview) view.current.requestMeasure()
  }, [active, preview])

  return (
    <>
      <div className='code-tools'>
        <code dir='rtl' title={path}><bdi>{path}</bdi></code>
        {!preview && <Tool icon={<SearchOutlined />} title={e('search')} action={() => openSearchPanel(view.current)} />}
        {!preview && <Tool icon={<RollbackOutlined />} title={zh ? '自动换行' : 'Word wrap'} pressed={wrap} action={() => setWrap(!wrap)} />}
        <Tool icon={<CopyOutlined />} title={e('copy')} action={() => copy(text)} />
        {!readOnly && isMarkdownFile(path) && <Tool icon={preview ? <FileTextOutlined /> : <EyeOutlined />} title={e(preview ? 'edit' : 'preview')} pressed={preview} action={() => setPreview(!preview)} />}
        {readOnly
          ? (
            <Button size='small' disabled={stale} icon={<DownloadOutlined />} onClick={() => doc.download()}>
              {e('download')}
            </Button>
            )
          : (
            <Button className='code-save' type='primary' size='small' aria-label={e('save')} icon={<SaveOutlined />} loading={saving} disabled={stale || !dirty} onClick={() => onSave(doc)}>
              {e('save')}
            </Button>
            )}
      </div>
      <div className='code-viewport' ref={parent} hidden={preview} />
      {preview && (
        <div className='simple-editor-preview'>
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: MarkdownLink }}>{text}</ReactMarkdown>
        </div>
      )}
      <div className='code-status'>
        <span className={dirty ? 'changed' : ''}>
          {readOnly && !stale && <><LockOutlined />{zh ? '只读预览' : 'Read-only preview'} · {(bytes / 1048576).toFixed(1)} MiB</>}
          {!readOnly && !stale && dirty && <><i />{zh ? '未保存' : 'Unsaved'}</>}
          {!readOnly && !stale && !dirty && <><CheckCircleOutlined />{zh ? '已同步' : 'Synced'}</>}
          {stale &&
            (zh ? '连接已断开' : 'Disconnected')}
        </span>
        <span>{zh ? '行 ' : 'Ln '}{position[0]} · {zh ? '列 ' : 'Col '}{position[1]}</span>
        <span>UTF-8</span>
        <span>{crlf ? 'CRLF' : 'LF'}</span>
        <b>{language}</b>
      </div>
    </>
  )
})
