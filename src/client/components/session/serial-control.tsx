/**
 * Serial tab controls in the session toolbar: DTR / RTS / break, CTS / DSR /
 * DCD leds, the view of received data (ascii / hex / dec / bin, frame bytes,
 * byte cursor), text encoding and text / raw byte send. Talks to TerminalSerial.serialEvent
 * (app/server/session-serial.js) over the tab's terminal socket.
 *
 * One icon in the toolbar, one panel behind it: the toolbar row is 32px high
 * and shared with the terminal / sftp icons, a row of pins and leds does not
 * fit it (and does not fit a phone at all). Desktop opens the panel as a
 * popover, next to the terminal; mobile opens the same panel as a modal
 * (see session-control.tsx, compact).
 */

import { useEffect, useRef, useState } from 'react'
import {
  Button, Checkbox, Divider, Input, Modal, Popover, Radio, Select, Space, Tooltip,
  type CheckboxChangeEvent
} from 'antd'
import {
  SlidersOutlined, ThunderboltOutlined
} from '@ant-design/icons'
import classnames from 'classnames'
import { parseSerialInput } from '../../common/serial-input'
import { serialControlWikiLink } from '../../common/constants'
import type { TerminalSocket } from '../../types/socket'
import HelpIcon from '../common/help-icon'
import { getTerminalRef } from '../common/ref'
import { serialEncoding, serialEncodingOptions } from '../bookmark-form/common/encodes'

interface Props {
  tabId: string
  encode?: string
  compact: boolean
}

interface FrameByteProps {
  label: string
  value?: number | null
  onChange(value: number | null): void
}

type SerialMode = Parameters<typeof parseSerialInput>[1]
type InputFormat = SerialMode | 'text'
type OutputLine = 'dtr' | 'rts'
const statusLines = ['cts', 'dsr', 'dcd'] as const
type StatusLine = typeof statusLines[number]

interface SerialState {
  dtr?: boolean
  rts?: boolean
  brk?: boolean
  cts?: boolean
  dsr?: boolean
  dcd?: boolean
  mode?: SerialMode
  ascii?: boolean
  start?: number | null
  stop?: number | null
  cursor?: { offset: number, byte: number } | null
  error?: string
}

type SerialCommand =
  | { cmd: 'get' }
  | ({ cmd: 'set' } & Pick<SerialState, OutputLine | 'brk'>)
  | ({ cmd: 'view' } & Pick<SerialState, 'mode' | 'ascii' | 'start' | 'stop'>)
  | { cmd: 'send', text: string }
  | { cmd: 'send', data: number[] }

const formats = (['ascii', 'hex', 'dec', 'bin'] as const).map(v => ({
  value: v,
  label: v.toUpperCase()
}))
const sendFormats = [...formats, { value: 'text', label: 'TEXT' }]

const placeholders = {
  text: 'text',
  hex: '1B 41 0D',
  dec: '27 65 13',
  bin: '00011011 01000001',
  ascii: 'text, \\r \\n \\xHH'
}

const lineNames = {
  dtr: 'DTR (data terminal ready)',
  rts: 'RTS (request to send)',
  cts: 'CTS (clear to send)',
  dsr: 'DSR (data set ready)',
  dcd: 'DCD (carrier detect)'
}

// modem status lines have no change event: polled while the tab is shown
const POLL = 300
// the break pulse is on the server; this is only the toolbar flash
const BREAK_FLASH = 300

const hexByte = (b: number | null | undefined) => typeof b === 'number'
  ? b.toString(16).toUpperCase().padStart(2, '0')
  : ''

const printable = (b: number) => b >= 0x20 && b < 0x7f
  ? `'${String.fromCharCode(b)}'`
  : '.'

/**
 * a frame byte as typed: '' -> null, '10' / '0x10' -> 16
 */
function parseFrameByte (text: string) {
  if (!text.trim()) {
    return null
  }
  const bytes = parseSerialInput(text, 'hex')
  if (bytes.length !== 1) {
    throw new Error('one byte, e.g. 10 or 0xFF')
  }
  return bytes[0]
}

// frame start / stop byte of the rx view: switch and value; the value
// stays when switched off
function FrameByte ({ label, value, onChange }: FrameByteProps) {
  const on = typeof value === 'number'
  const [text, setText] = useState(hexByte(value))
  const [error, setError] = useState('')
  useEffect(() => {
    if (typeof value === 'number') {
      setText(hexByte(value))
    }
  }, [value])
  // the byte typed, or undefined (error shown)
  function parse (t: string) {
    try {
      const b = parseFrameByte(t)
      setError(b === null && on ? 'enter a byte, e.g. 10' : '')
      return b
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return undefined
    }
  }
  function apply () {
    const b = parse(text)
    if (on && typeof b === 'number' && b !== value) {
      onChange(b)
    }
  }
  function onSwitch (ev: CheckboxChangeEvent) {
    if (!ev.target.checked) {
      setError('')
      return onChange(null)
    }
    const b = parse(text)
    if (typeof b === 'number') {
      onChange(b)
    } else if (b === null) {
      setError('enter a byte first, e.g. 10')
    }
  }
  return (
    <div className='pd1t'>
      <Space size='small' align='center'>
        <Checkbox checked={on} onChange={onSwitch}>
          {label}
        </Checkbox>
        <Input
          size='small'
          value={text}
          status={error ? 'error' : ''}
          placeholder='10'
          style={{ width: 72 }}
          onChange={ev => setText(ev.target.value)}
          onPressEnter={apply}
          onBlur={apply}
        />
      </Space>
      {error ? <div className='color-red font12'>{error}</div> : null}
    </div>
  )
}

// what the tab last sent, so a poll that changes nothing does not rerender
function sameState (a: SerialState, b: SerialState) {
  const keys = ['dtr', 'rts', 'brk', 'cts', 'dsr', 'dcd', 'mode', 'ascii',
    'start', 'stop', 'error'] as const
  for (const k of keys) {
    if (a[k] !== b[k]) {
      return false
    }
  }
  const x = a.cursor
  const y = b.cursor
  return x === y || (!!x && !!y && x.offset === y.offset && x.byte === y.byte)
}

export default function SerialControl ({ tabId, encode, compact }: Props) {
  const [st, setSt] = useState<SerialState>({})
  const [inputFormat, setInputFormat] = useState<InputFormat>('hex')
  const [text, setText] = useState('')
  const [inputError, setInputError] = useState('')
  // compact mode: the panel is a modal, the toolbar only holds the trigger
  const [open, setOpen] = useState(false)
  // break flash only, see BREAK_FLASH
  const [brk, setBrk] = useState(false)
  const bound = useRef<TerminalSocket | null | undefined>(null)
  const brkTimer = useRef<number | undefined>(undefined)

  const getTerminal = () => getTerminalRef(tabId)

  function send (msg: SerialCommand) {
    const term = getTerminal()
    if (term?.socket?.readyState === 1) {
      term.sendControl?.(JSON.stringify({ action: 'serial-event', ...msg }))
    }
  }

  useEffect(() => {
    const onMsg = (ev: MessageEvent<unknown>) => {
      if (typeof ev.data !== 'string') {
        return
      }
      try {
        const msg: SerialState & { action: string } = JSON.parse(ev.data)
        if (msg.action === 'serial-event') {
          setSt(prev => sameState(prev, msg) ? prev : msg)
        }
      } catch (e) {}
    }
    const tick = () => {
      // the socket is replaced on reconnect
      const s = getTerminal()?.socket
      if (s !== bound.current) {
        bound.current?.removeEventListener('message', onMsg)
        s?.addEventListener('message', onMsg)
        bound.current = s
      }
      if (window.store?.activeTabId === tabId) {
        send({ cmd: 'get' })
      }
    }
    // back from a hidden window: the leds are stale, ask right away
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        tick()
      }
    }
    tick()
    const timer = setInterval(tick, POLL)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      bound.current?.removeEventListener('message', onMsg)
      bound.current = null
    }
  }, [tabId])

  useEffect(() => () => clearTimeout(brkTimer.current), [])

  function onSend () {
    try {
      const payload = inputFormat === 'text' ? { text } : { data: parseSerialInput(text, inputFormat) }
      setInputError('')
      send({ cmd: 'send', ...payload })
    } catch (e) {
      setInputError(e instanceof Error ? e.message : String(e))
    }
  }

  function onBreak () {
    send({ cmd: 'set', brk: true })
    setBrk(true)
    clearTimeout(brkTimer.current)
    brkTimer.current = setTimeout(() => setBrk(false), BREAK_FLASH)
  }

  const mode = st.mode || 'ascii'
  const framed = typeof st.start === 'number' || typeof st.stop === 'number'
  const cur = st.cursor
  const onOff = (name: keyof typeof lineNames) => `${lineNames[name]}: ${st[name] ? 'asserted' : 'idle'}`
  const cursorText = cur
    ? `#${cur.offset} 0x${hexByte(cur.byte)} ${cur.byte} ${cur.byte.toString(2).padStart(8, '0')} ${printable(cur.byte)}`
    : ''

  // asserted line: green, like a led. Idle stays in the normal text color,
  // color-green is a color utility, see css/includes/text.styl
  const litIf = (on: boolean | undefined, cls: string) => classnames(cls, { 'color-green': on })

  const lineSwitch = (name: OutputLine) => send({ cmd: 'set', [name]: !st[name] })

  const viewBody = (
    <div>
      <div className='font12 pd1b'>Received data as</div>
      <Radio.Group
        size='small'
        optionType='button'
        value={mode}
        options={formats}
        onChange={ev => send({ cmd: 'view', mode: ev.target.value })}
      />
      <div className='pd1t'>
        <Checkbox
          checked={st.ascii !== false}
          disabled={mode === 'ascii'}
          onChange={ev => send({ cmd: 'view', ascii: ev.target.checked })}
        >
          ASCII column
        </Checkbox>
      </div>
      <FrameByte
        label='Frame start'
        value={st.start}
        onChange={start => send({ cmd: 'view', start })}
      />
      <FrameByte
        label='Frame stop'
        value={st.stop}
        onChange={stop => send({ cmd: 'view', stop })}
      />
      <div className='font12 pd1t'>
        Frame bytes start a new line and redraw what was received. In HEX /
        DEC / BIN the arrow keys move the byte cursor, they are not sent.
      </div>
    </div>
  )

  const sendBody = (autoFocus: boolean) => (
    <div>
      <Space.Compact block>
        <Select<InputFormat>
          size='small'
          value={inputFormat}
          options={sendFormats}
          onChange={setInputFormat}
          popupMatchSelectWidth={false}
          style={{ width: 78 }}
        />
        <Input
          size='small'
          autoFocus={autoFocus}
          value={text}
          status={inputError ? 'error' : ''}
          placeholder={placeholders[inputFormat]}
          onChange={ev => setText(ev.target.value)}
          onPressEnter={onSend}
        />
        <Button size='small' onClick={onSend}>Send</Button>
      </Space.Compact>
      {inputError ? <div className='color-red font12 pd1t'>{inputError}</div> : null}
    </div>
  )

  // CTS / DSR / DCD: set by the device, shown only
  const led = (name: StatusLine, withLabel: boolean, cls: string) => (
    <Tooltip key={name} title={onOff(name)}>
      <span className={litIf(st[name], classnames(cls, 'font12'))}>
        ●{withLabel ? ` ${name.toUpperCase()}` : ''}
      </span>
    </Tooltip>
  )

  const lineButton = (name: OutputLine, label: string) => (
    <Button
      key={name}
      size='small'
      type={st[name] ? 'primary' : 'default'}
      onClick={() => lineSwitch(name)}
    >
      {label}
    </Button>
  )

  // ---- one icon, one panel, on both ----

  const panel = (
    <Space direction='vertical' size='small' style={{ width: '100%' }}>
      <Space size='small' wrap>
        {lineButton('dtr', 'DTR')}
        {lineButton('rts', 'RTS')}
        <Button size='small' icon={<ThunderboltOutlined />} onClick={onBreak}>
          Break
        </Button>
        {/* the panel is a row of one letter buttons and leds: the wiki page
            is where the words are, next to the buttons that need them */}
        <HelpIcon link={serialControlWikiLink} />
      </Space>
      <div className='font12'>
        {statusLines.map(n => led(n, true, 'mg2r'))}
      </div>
      <Divider style={{ margin: '4px 0' }} />
      <Space size='small'>
        <span className='font12'>{window.translate('encode')}</span>
        <Select
          size='small'
          aria-label={window.translate('encode')}
          value={serialEncoding(encode)}
          options={serialEncodingOptions}
          onChange={value => getTerminal()?.switchEncoding(value)}
          style={{ width: 140 }}
        />
      </Space>
      {viewBody}
      <Divider style={{ margin: '4px 0' }} />
      {sendBody(false)}
      {cur
        ? (
          <div className='font12'>
            Byte at the cursor: {cursorText}
          </div>
          )
        : null}
      {st.error ? <div className='color-red font12'>{st.error}</div> : null}
    </Space>
  )

  const trigger = (onClick?: () => void) => (
    // no tooltip while the panel is open: it paints over the panel
    <Tooltip title={open ? undefined : 'Serial: DTR / RTS / break, encoding, view received data, send text or bytes'}>
      <SlidersOutlined
        className={litIf(mode !== 'ascii' || framed || brk, 'sess-icon pointer')}
        onClick={onClick}
      />
    </Tooltip>
  )

  // a phone: a popover inside the "…" popover lands off the screen, and the
  // panel is taller than the room under the toolbar
  if (compact) {
    return (
      <>
        {trigger(() => setOpen(true))}
        <Modal
          open={open}
          onCancel={() => setOpen(false)}
          footer={null}
          title='Serial'
          width={320}
          destroyOnHidden
        >
          {panel}
        </Modal>
      </>
    )
  }

  // desktop: a popover, so the terminal stays visible while the view changes
  return (
    <Popover
      content={<div style={{ width: 300 }}>{panel}</div>}
      trigger='click'
      placement='bottomRight'
      open={open}
      onOpenChange={setOpen}
    >
      {trigger()}
    </Popover>
  )
}
