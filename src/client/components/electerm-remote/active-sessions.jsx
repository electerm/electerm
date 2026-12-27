import { auto } from 'manate/react'
import { Button, Space } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, DisconnectOutlined } from '@ant-design/icons'
import { SettingsSection } from '../setting-panel/settings-layout'
import { disconnectSession } from './peer'

const e = window.translate

function goToTab (tab) {
  window.store.hideSettingModal()
  window.store.clickTab(tab.id, tab.batch)
}

export default auto(function ActiveSessions () {
  const { remoteSessions, tabs } = window.store
  const title = e('Active sessions')
  return (
    <SettingsSection id='remote-sessions' title={`${title} (${remoteSessions.length})`}>
      {remoteSessions.length === 0
        ? <div className='preferences-row'>{e('No active sessions')}</div>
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
                      {' '}{e(incoming ? 'Incoming' : 'Outgoing')} · {address}
                    </strong>
                    {tab && <span>{e('Tab')} {tab.tabCount}{tab.title && ` · ${tab.title}`}</span>}
                    <span>{e('Connected since')} <time dateTime={since.toISOString()}>{since.toLocaleString()}</time></span>
                  </div>
                  <Space wrap>
                    {tab && <Button onClick={() => goToTab(tab)}>{e('Go to tab')}</Button>}
                    <Button
                      danger icon={<DisconnectOutlined />}
                      title={incoming ? e('Disconnect this viewer and keep listening') : undefined}
                      onClick={() => disconnectSession(id, e('Disconnected'))}
                    >
                      {e('disconnect')}
                    </Button>
                  </Space>
                </div>
              )
            })}
          </div>
          )}
    </SettingsSection>
  )
})
