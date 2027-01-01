import { auto } from '@electerm/manate/react'
import { Button } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, DisconnectOutlined } from '@ant-design/icons'
import { maskIPv4 } from '../../common/is-ip.ts'
import { SettingsSection } from '../setting-panel/settings-layout'
import { disconnectSession } from './peer'

const e = window.translate

export default auto(function ActiveSessions () {
  const { remoteSessions, tabs, config } = window.store
  const title = e('sessions')
  const display = (text?: string) => config.hideIP ? maskIPv4(text) : text
  return (
    <SettingsSection id='remote-sessions' title={`${title} (${remoteSessions.length})`}>
      {remoteSessions.length === 0
        ? <div className='preferences-row'>{e('notFoundContent')}</div>
        : (
          <div role='list' aria-label={title}>
            {remoteSessions.map(({ id, incoming, address, tabId, connectedAt, expiresAt }) => {
              const tab = !incoming && tabs.find(item => item.id === tabId)
              const since = new Date(connectedAt)
              return (
                <div className='preferences-row' role='listitem' key={id}>
                  <div className='remote-session-info'>
                    <strong>
                      {incoming ? <ArrowDownOutlined /> : <ArrowUpOutlined />}
                      {' '}{e(incoming ? 'incoming' : 'outgoing')} · {display(address)}
                    </strong>
                    {tab && <span>{e('tabNumber')} {tab.tabCount}{tab.title && display(` · ${tab.title}`)}</span>}
                    <span>{e('startTime')} <time dateTime={since.toISOString()}>{since.toLocaleString()}</time></span>
                    {expiresAt && <span>{e('finishTime')} <time>{new Date(expiresAt).toLocaleTimeString()}</time></span>}
                  </div>
                  <Button
                    danger icon={<DisconnectOutlined />}
                    title={incoming ? e('remoteDisconnectViewer') : undefined}
                    onClick={() => disconnectSession(id, e('disconnected'))}
                  >
                    {e('disconnect')}
                  </Button>
                </div>
              )
            })}
          </div>
          )}
    </SettingsSection>
  )
})
