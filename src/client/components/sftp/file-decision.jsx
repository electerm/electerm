import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Tooltip } from 'antd'
import { copy } from '../../common/clipboard'
import { CopyOutlined, DeleteOutlined, FileOutlined, FolderFilled, SwapOutlined } from '@ant-design/icons'
import { filesize } from 'filesize'
import { formatFileTime } from '../../common/time'
import './file-decision.styl'

const e = window.translate
const label = (cn, en) => /^zh/i.test(window.store.config.language || window.initLanguage) ? cn : en

export function DecisionTitle ({ deleting, directory }) {
  const Icon = deleting ? DeleteOutlined : SwapOutlined
  const subject = directory ? label('目标中已有同名文件夹', 'Folder already exists') : label('目标中已有同名文件', 'File already exists')
  return (
    <div className='decision-title'>
      <Icon />
      {deleting ? label('确认删除', 'Confirm deletion') : subject}
    </div>
  )
}

function Kind ({ folder }) {
  return folder ? <FolderFilled /> : <FileOutlined />
}

const graphemes = new Intl.Segmenter()

export function DecisionName ({ name }) {
  const ref = useRef(null)
  const [display, setDisplay] = useState(name)
  useLayoutEffect(() => {
    const node = ref.current
    const ctx = document.createElement('canvas').getContext('2d')
    const chars = Array.from(graphemes.segment(name), item => item.segment)
    const dot = chars.lastIndexOf('.')
    const suffix = dot > 0 ? chars.length - dot : 0
    const update = () => {
      const width = node.clientWidth - 1
      const style = window.getComputedStyle(node)
      ctx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
      ctx.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
      const fits = text => ctx.measureText(text).width <= width
      if (fits(name)) return setDisplay(name)
      // Keep the extension intact whenever it fits alongside the first character.
      let low = 2
      let high = chars.length - 1
      let best = chars[0] + '…' + chars.at(-1)
      while (low <= high) {
        const count = Math.floor((low + high) / 2)
        const end = Math.min(count - 1, Math.max(suffix, Math.floor(count * 0.45)))
        const candidate = chars.slice(0, count - end).join('') + '…' + chars.slice(-end).join('')
        if (fits(candidate)) {
          best = candidate
          low = count + 1
        } else high = count - 1
      }
      setDisplay(best)
    }
    const observer = new ResizeObserver(update)
    observer.observe(node)
    update()
    return () => observer.disconnect()
  }, [name])
  const clipped = name !== display
  return (
    <Tooltip
      placement='bottom'
      title={clipped ? name : null} trigger={['hover', 'focus']}
      styles={{
        root: { maxWidth: 'min(680px, 100vw - 32px)', boxSizing: 'border-box' },
        body: { overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', userSelect: 'text' }
      }}
    >
      <span ref={ref} className='decision-name' aria-label={name} tabIndex={clipped ? 0 : undefined}>{display}</span>
    </Tooltip>
  )
}

function DecisionPath ({ path, name }) {
  if (!path) return null
  // Show the common filename once, above both versions. Keep the exact
  // full path available for copying, including renamed destinations.
  const common = name && (path.endsWith('/' + name) || path.endsWith('\\' + name))
  const display = common ? path.slice(0, -name.length) : path
  const parts = display.split(/[\\/]/).filter(Boolean)
  const long = display.length > 100
  const preview = parts.length > 2
    ? display.slice(0, display.indexOf(parts[0]) + Math.min(18, parts[0].length)) + '…' + display.slice(-28)
    : display.slice(0, 18) + '…' + display.slice(-28)
  const title = label('复制完整路径', 'Copy full path')
  return (
    <div className='decision-path'>
      {long
        ? (
          <details>
            <summary>
              <code>{preview}</code>
              <span>{label('完整路径', 'Full path')}</span>
            </summary>
            <code>{path}</code>
          </details>
          )
        : <code>{display}</code>}
      <Button type='text' size='small' title={title} aria-label={title} icon={<CopyOutlined />} onClick={() => copy(path)} />
    </div>
  )
}

function Version ({ file, path, name, type, incoming, newer }) {
  return (
    <div className='file-version'>
      <div className='version-source'>
        <b>{incoming ? label('传入', 'Incoming') : label('现有', 'Existing')}</b>
        <span>{e(type)}</span>
      </div>
      <div className='version-info'>
        <DecisionPath path={path} name={name} />
        <div className='version-stats'>
          {!file.isDirectory && file.size != null && <span>{filesize(file.size)}</span>}
          <time>{formatFileTime(file.modifyTime, file.rawModifyTime)}</time>
          {newer && <b>{label('较新', 'Newer')}</b>}
        </div>
      </div>
    </div>
  )
}

export function ConflictSummary ({ transfer }) {
  const { fromFile, toFile, fromPath, toPath, typeFrom, typeTo } = transfer
  const { name, isDirectory } = fromFile
  const delta = fromFile.modifyTime != null && toFile.modifyTime != null
    ? fromFile.modifyTime - toFile.modifyTime
    : 0
  return (
    <div className='confirms-content-wrap'>
      <div className='decision-subject'><Kind folder={isDirectory} /><DecisionName name={name} /></div>
      <div className='decision-list'>
        <Version incoming name={name} file={fromFile} path={fromPath} type={typeFrom} newer={delta > 0} />
        <Version name={name} file={toFile} path={toPath} type={typeTo} newer={delta < 0} />
      </div>
      <div className='decision-note'>
        {isDirectory
          ? label('合并会将内容写入已有文件夹。重命名可保留两个文件夹。', 'Merge into the existing folder, or rename the incoming folder to keep both.')
          : label('覆盖将替换目标文件。选择重命名可保留两个版本。', 'Overwrite replaces the existing file. Rename the incoming file to keep both versions.')}
      </div>
    </div>
  )
}

export function DeleteSummary ({ files, host }) {
  const first = files[0]
  const remote = first.type === 'remote'
  const folders = files.filter(file => file.isDirectory).length
  const shared = files.every(file => file.path === first.path)
  return (
    <div>
      <div className='decision-subject'>
        {label('删除选中的 ' + files.length + ' 项？', 'Delete ' + files.length + (files.length === 1 ? ' item?' : ' items?'))}
      </div>
      <div className='decision-location'>
        <b>{remote ? [e('remote'), host].filter(Boolean).join(' · ') : e('local')}</b>
        {shared && <DecisionPath path={first.path} />}
      </div>
      <div className='decision-list delete-items'>
        {files.slice(0, 50).map(file => (
          <div key={file.id || file.path + '/' + file.name}>
            <Kind folder={file.isDirectory} />
            <div className='delete-name'><DecisionName name={file.name} />{!shared && <DecisionPath path={file.path} />}</div>
            <small>{e(file.isDirectory ? 'folder' : 'file')}</small>
          </div>
        ))}
        {files.length > 50 && <div>{label('另有 ' + (files.length - 50) + ' 项', 'And ' + (files.length - 50) + ' more')}</div>}
      </div>
      <div className='decision-note'>
        {folders > 0 && label('文件夹内的内容也会被删除。', 'Folder contents will also be deleted. ')}
        {label('此操作无法撤销。', 'This action cannot be undone.')}
      </div>
    </div>
  )
}
