import { Button, Input, Space } from 'antd'
import { CopyOutlined } from '@ant-design/icons'
import { copy, copyFullSelection } from '../../common/clipboard'
import { terminalRemoteType } from '../../common/constants'
import { stringifyQuickConnect } from '../../common/quick-connect-string'
import { passwordLabel } from './labels'

const e = window.translate

export default function RemoteQuickConnect ({ host, displayHost, port, temporary }) {
  const label = `${e('quickConnect')} · ${passwordLabel('temporary')}`
  const copyLabel = `${e('copy')} · ${label}`
  const format = host => stringifyQuickConnect({ type: terminalRemoteType, host, port, password: temporary })
  const copyLink = () => copy(format(host))

  return (
    <>
      <span>{label}</span>
      <Space.Compact block className='remote-quick-connect'>
        <Input
          readOnly aria-label={label} autoComplete='off' value={format(displayHost)}
          onFocus={ev => ev.target.select()}
          onCopy={event => copyFullSelection(event, copyLink)}
        />
        <Button icon={<CopyOutlined />} title={copyLabel} aria-label={copyLabel} onClick={copyLink} />
      </Space.Compact>
    </>
  )
}
