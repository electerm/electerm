import { remoteFileMode } from './preview-policy'
import FileIcon from './file-icon'
import { createPortal } from 'react-dom'
import { Component } from 'react'
import { Button, Modal, Spin, Tabs } from 'antd'
import { CloseOutlined, CodeOutlined, FileTextOutlined, FullscreenExitOutlined, FullscreenOutlined, MinusOutlined, UpOutlined } from '@ant-design/icons'
import RemoteCode from './remote-code'
import SudoUpload from '../file-transfer/sudo-upload'
import './remote-editor.styl'

const e = window.translate
const zh = /^zh/i.test(window.store.config.language || window.initLanguage)

const margin = 12
const sizeKey = 'sftp.remoteEditorSize'

function savedSize () {
  try {
    const size = JSON.parse(window.localStorage.getItem(sizeKey))
    if (Number.isFinite(size?.width) && size.width > 0 &&
        Number.isFinite(size.height) && size.height > 0) return size
  } catch {}
}

function initialPosition (list) {
  const available = window.innerWidth - 2 * margin
  const leftSpace = (list?.left || 0) - 2 * margin
  const onLeft = leftSpace >= 460
  const size = savedSize()
  const defaultWidth = Math.min(onLeft ? leftSpace : Math.max(420, available * 0.56), 800)
  const defaultHeight = constrain(window.innerHeight * 0.72, 360, 780)
  const width = constrain(size?.width ?? defaultWidth, 360, available)
  const height = constrain(size?.height ?? defaultHeight, 300, window.innerHeight - 2 * margin)
  return {
    width,
    height,
    left: onLeft ? margin : window.innerWidth - margin - width,
    top: (window.innerHeight - height) / 2
  }
}

function constrain (value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export default class RemoteEditor extends Component {
  state = { documents: [], minimized: false, ...initialPosition(this.props.request.listBounds) }

  componentDidMount () {
    window.addEventListener('resize', this.fitWindow)
    this.open(this.props.request)
  }

  componentDidUpdate (prev) {
    if (prev.request !== this.props.request) this.open(this.props.request)
  }

  componentWillUnmount () {
    window.removeEventListener('resize', this.fitWindow)
    this.closed = true
    this.state.documents.forEach(doc => doc.transport?.destroy())
  }

  fitWindow = () => {
    const width = Math.min(this.state.width, window.innerWidth - margin * 2)
    const height = Math.min(this.state.height, window.innerHeight - margin * 2)
    this.setState({
      width,
      height,
      left: constrain(this.state.left, margin, window.innerWidth - margin - width),
      top: constrain(this.state.top, margin, window.innerHeight - margin - height)
    })
  }

  handlePointer = (event, resize = false) => {
    if (event.button !== 0 || event.target.closest('button')) return
    event.preventDefault()
    const grip = event.currentTarget
    const { left, top, width, height } = this.state
    const { clientX, clientY } = event
    let resized
    grip.setPointerCapture(event.pointerId)
    grip.onpointermove = move => {
      const dx = move.clientX - clientX
      const dy = move.clientY - clientY
      if (resize) {
        resized = {
          width: constrain(width + dx, 360, window.innerWidth - left - margin),
          height: constrain(height + dy, 300, window.innerHeight - top - margin)
        }
        this.setState(resized)
      } else {
        this.setState({
          left: constrain(left + dx, margin, window.innerWidth - width - margin),
          top: constrain(top + dy, margin, window.innerHeight - height - margin)
        })
      }
    }
    grip.onlostpointercapture = () => {
      grip.onpointermove = grip.onlostpointercapture = null
      if (resized) {
        try { window.localStorage.setItem(sizeKey, JSON.stringify(resized)) } catch {}
      }
    }
  }

  handleClose = () => {
    const dirty = this.state.documents.filter(doc => doc.text !== doc.saved)
    if (!dirty.length) return this.props.onClose()
    Modal.confirm({
      title: zh ? '放弃未保存的更改并关闭编辑器？' : 'Discard changes and close editor?',
      content: dirty.map(doc => <div key={doc.key}>{doc.path}</div>),
      okText: zh ? '放弃更改' : 'Discard',
      cancelText: e('cancel'),
      okButtonProps: { danger: true },
      onOk: this.props.onClose
    })
  }

  update = (key, patch) => {
    if (this.closed) return
    this.setState(({ documents }) => ({
      documents: documents.map(doc => doc.key === key ? { ...doc, ...patch } : doc)
    }))
  }

  open = request => {
    this.setState({ minimized: false })
    const { path, client, key } = request
    const existing = this.state.documents.find(doc => doc.path === path && doc.client === client)
    if (existing) return this.setState({ active: existing.key })
    this.setState(({ documents }) => ({ active: key, documents: [...documents, request] }))
    this.load(request)
  }

  load = async (request, password, remember, reuse = true) => {
    const { path, client, key } = request
    if (this.closed || client !== this.props.client) return
    this.update(key, { prompt: null, error: '' })
    try {
      const result = client.type === 'ftp'
        ? { text: await client.readFile(path) }
        : await client.readFile(path, { preview: true, password, reuse })
      if (client !== this.props.client) throw new Error(zh ? '连接已断开' : 'Disconnected')
      if (result.denied) {
        return this.update(key, {
          prompt: {
            ...request.destination,
            preview: true,
            remotePath: path,
            handleAnswer: (answer, commit, allowReuse) => {
              if (answer === null) return this.handleRemove(key)
              this.load(request, answer, commit, allowReuse)
            }
          }
        })
      }
      const raw = typeof result === 'string' ? result : result.text
      if (typeof raw !== 'string' || raw.includes('\0') || raw.includes('\uFFFD')) {
        throw new Error(zh ? '仅支持编辑 UTF-8 文本文件' : 'Only UTF-8 text files can be edited')
      }
      const text = raw.replace(/\r\n?/g, '\n')
      const bytes = result.bytes ?? new TextEncoder().encode(raw).length
      const readOnly = remoteFileMode(bytes) !== 'edit'
      this.update(key, { text, saved: text, crlf: raw.includes('\r\n'), readOnly, bytes })
      remember?.()
    } catch (err) {
      this.update(key, { error: err.message })
    }
  }

  handleRemove = key => {
    const doc = this.state.documents.find(d => d.key === key)
    if (!doc || doc.saving) return
    const close = () => {
      const { documents, active } = this.state
      const index = documents.findIndex(d => d.key === key)
      const rest = documents.filter(d => d.key !== key)
      if (!rest.length) return this.props.onClose()
      this.setState({ documents: rest, active: active === key ? (rest[index] || rest[index - 1]).key : active })
    }
    if (doc.text === doc.saved) return close()
    Modal.confirm({
      title: zh ? '放弃未保存的更改？' : 'Discard unsaved changes?',
      content: doc.path,
      okText: zh ? '放弃更改' : 'Discard',
      cancelText: e('cancel'),
      okButtonProps: { danger: true },
      onOk: close
    })
  }

  handleSave = async doc => {
    const { key, client, text, saved, path, mode, crlf } = doc
    if (doc.readOnly || doc.saving || client !== this.props.client || text === saved) return
    const snapshot = crlf ? text.replaceAll('\n', '\r\n') : text
    this.update(key, { saving: true, error: '' })
    let commit, cancelled
    const finish = error => {
      if (this.closed) return
      const patch = { saving: false, transport: null, error, prompt: null }
      if (!error && !cancelled) {
        patch.saved = text
        commit?.()
        if (client === this.props.client) this.props.refresh()
      }
      this.update(key, patch)
    }
    try {
      if (client.type === 'ftp') {
        await client.writeFile(path, snapshot, mode)
        return finish()
      }
      const transport = await client.upload({
        remotePath: path,
        editorText: snapshot,
        options: { mode, promptForSudo: true },
        onData () {},
        onPermissionDenied: reply => {
          this.update(key, {
            prompt: {
              ...doc.destination,
              editing: true,
              remotePath: path,
              handleAnswer: (password, remember) => {
                cancelled = password === null
                commit = remember
                this.update(key, { prompt: null })
                reply(password)
              }
            }
          })
        },
        onEnd: () => finish(),
        onError: err => finish(cancelled ? '' : err.message)
      })
      if (this.closed) transport.destroy()
      else this.update(key, { transport })
    } catch (err) {
      finish(err.message)
    }
  }

  renderDocument (doc) {
    const { key, text, error, prompt } = doc
    const stale = this.props.client !== doc.client
    const keyDown = event => {
      event.stopPropagation()
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        this.handleSave(doc)
      }
    }
    return (
      <div className='remote-document' onKeyDown={keyDown}>
        {text === undefined
          ? !error && <Spin />
          : (
            <RemoteCode
              doc={doc} stale={stale}
              active={this.props.visible && !this.state.minimized && key === this.state.active}
              onChange={text => this.update(key, { text })}
              onSave={this.handleSave}
            />
            )}
        {error && (
          <div role='alert'>
            {error}
            {text === undefined && !stale && (
              <div>
                <Button size='small' onClick={() => this.load(doc)}>{zh ? '重试' : 'Retry'}</Button>
                <Button size='small' type='link' onClick={() => doc.download()}>{e('download')}</Button>
              </div>
            )}
          </div>
        )}
        {prompt && !stale && this.props.visible && key === this.state.active && <SudoUpload prompt={prompt} onAnswer={prompt.handleAnswer} />}
      </div>
    )
  }

  render () {
    const { active, documents } = this.state
    const items = documents.map(doc => ({
      key: doc.key,
      label: (
        <span className='editor-tab-name' title={doc.path}>
          <FileIcon file={doc} />
          <span className='elli'>{doc.name}</span>
          {doc.text !== doc.saved && <i />}
        </span>
      ),
      closable: !doc.saving,
      children: this.renderDocument(doc)
    }))
    const { minimized, maximized, left, top, width, height } = this.state
    const current = documents.find(doc => doc.key === active)
    const title = zh ? '远程文件编辑器' : 'Remote file editor'
    const minimize = zh ? '最小化编辑器' : 'Minimize editor'
    const maximize = maximized ? (zh ? '还原窗口' : 'Restore window') : (zh ? '最大化' : 'Maximize')
    const toggleMaximize = () => this.setState({ maximized: !maximized })
    const restore = zh ? '恢复编辑器' : 'Restore editor'
    return createPortal(
      <>
        {this.props.visible && minimized && (
          <button
            className='remote-editor-restore' type='button' title={restore} aria-label={restore}
            onClick={() => this.setState({ minimized: false })}
          >
            <FileTextOutlined />
            <span className='elli'>{current?.name}</span>
            <b>{documents.length}</b>
            <UpOutlined />
          </button>
        )}
        <section
          role='dialog' aria-label={title} aria-modal='false'
          className='remote-editor-pane' hidden={!this.props.visible || minimized}
          style={maximized ? { inset: margin } : { left, top, width, height }}
        >
          <header
            className='remote-editor-title'
            onPointerDown={maximized ? undefined : this.handlePointer}
            onDoubleClick={event => { if (!event.target.closest('button')) toggleMaximize() }}
          >
            <CodeOutlined />
            <strong>{title}</strong>
            <span className='elli'>{[current?.destination.username, current?.destination.host].filter(Boolean).join('@')}</span>
            <Button type='text' size='small' title={minimize} aria-label={minimize} icon={<MinusOutlined />} onClick={() => this.setState({ minimized: true })} />
            <Button type='text' size='small' title={maximize} aria-label={maximize} icon={maximized ? <FullscreenExitOutlined /> : <FullscreenOutlined />} onClick={toggleMaximize} />
            <Button type='text' size='small' title={e('close')} aria-label={e('close')} disabled={documents.some(doc => doc.saving)} icon={<CloseOutlined />} onClick={this.handleClose} />
          </header>
          <Tabs
            className='remote-editor' type='editable-card' size='small' hideAdd
            activeKey={active} items={items} onChange={active => this.setState({ active })}
            onEdit={this.handleRemove}
          />
          {!maximized && <div className='remote-editor-resize' onPointerDown={event => this.handlePointer(event, true)} />}
        </section>
      </>,
      document.body
    )
  }
}
