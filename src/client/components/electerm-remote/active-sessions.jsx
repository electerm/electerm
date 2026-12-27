import { auto } from 'manate/react'
import { Button } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, DisconnectOutlined } from '@ant-design/icons'
import { maskHost } from '../../common/create-title'
import { SettingsSection } from '../setting-panel/settings-layout'
import { disconnectSession } from './peer'

const e = window.translate

export default auto(function ActiveSessions () {
  const { remoteSessions, tabs, config } = window.store
  const title = e('sessions')
  return (
    <SettingsSection id='remote-sessions' title={`${title} (${remoteSessions.length})`}>
      {remoteSessions.length === 0
        ? <div className='preferences-row'>{e('notFoundContent')}</div>
        : (
          <div role='list' aria-label={title}>
            {remoteSessions.map(({ id, incoming, address, tabId, connectedAt }) => {
              const tab = !incoming && tabs.find(item => item.id === tabId)
              const since = new Date(connectedAt)
              return (
                <div className='preferences-row' role='listitem' key={id}>
                  <div className='remote-session-info'>
                    <strong>
                      {incoming ? <ArrowDownOutlined /> : <ArrowUpOutlined />}
                      {' '}{e(incoming ? 'incoming' : 'outgoing')} · {config.hideIP ? maskHost(address) : address}
                    </strong>
                    {tab && <span>{e('tabNumber')} {tab.tabCount}{tab.title && ` · ${tab.title}`}</span>}
                    <span>{e('startTime')} <time dateTime={since.toISOString()}>{since.toLocaleString()}</time></span>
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
