import { useState, useEffect } from 'react'
import { Button, Tooltip, Tag, Space } from 'antd'
import message from '../common/message'
import { CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons'

const e = window.translate
type RegistrationStatus = Awaited<ReturnType<typeof window.pre.runGlobalAsync<'checkProtocolRegistration'>>>

export default function DeepLinkControl () {
  const [loading, setLoading] = useState(false)
  const [registrationStatus, setRegistrationStatus] = useState<RegistrationStatus | null>(null)

  const checkRegistrationStatus = async () => {
    try {
      const status = await window.pre.runGlobalAsync('checkProtocolRegistration')
      setRegistrationStatus(status)
    } catch (error) {
      console.error('Failed to check protocol registration:', error)
    }
  }

  useEffect(() => {
    checkRegistrationStatus()
  }, [])

  const handleRegister = async () => {
    setLoading(true)
    try {
      const result = await window.pre.runGlobalAsync('registerDeepLink', true)
      if (result.registered) {
        message.success(e('registerDeepLink') + ' · ' + e('finished'))
        await checkRegistrationStatus()
      } else {
        message.warning([e('registerDeepLink'), e('skip'), result.reason].filter(Boolean).join(' · '))
      }
    } catch (error) {
      message.error(e('registerDeepLink') + ' · ' + e('error'))
      console.error('Registration error:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleUnregister = async () => {
    setLoading(true)
    try {
      await window.pre.runGlobalAsync('unregisterDeepLink')
      message.success(e('unregisterDeepLink') + ' · ' + e('finished'))
      await checkRegistrationStatus()
    } catch (error) {
      message.error(e('unregisterDeepLink') + ' · ' + e('error'))
      console.error('Unregistration error:', error)
    } finally {
      setLoading(false)
    }
  }

  const isAnyProtocolRegistered = () => {
    if (!registrationStatus) return false
    return Object.values(registrationStatus).some(status => status === true)
  }

  const isAllProtocolsRegistered = () => {
    if (!registrationStatus) return false
    return Object.values(registrationStatus).every(status => status === true)
  }

  const renderTooltipContent = () => {
    const protocols = ['ssh', 'telnet', 'rdp', 'vnc', 'serial', 'spice', 'electerm', 'ftp']

    return (
      <div>
        <div className='pd1b'>{e('registerDeepLink')} · electerm</div>
        <Space size='small' wrap>
          {protocols.map(protocol => {
            const registered = registrationStatus?.[protocol]
            return (
              <Tag
                key={protocol} variant='solid'
                icon={registered === undefined ? undefined : (registered ? <CheckCircleOutlined /> : <CloseCircleOutlined />)}
                color={registered ? 'success' : 'default'}
              >
                {protocol}://
              </Tag>
            )
          })}
        </Space>
      </div>
    )
  }

  const isRegistered = isAnyProtocolRegistered()
  const isAllRegistered = isAllProtocolsRegistered()

  return (
    <div className='pd2b'>
      <Tooltip
        title={renderTooltipContent()}
      >
        <div className='deep-link-btns'>
          {
            !isAllRegistered && (
              <Button
                type='primary'
                onClick={handleRegister}
                loading={loading}
              >
                {e('registerDeepLink')}
              </Button>
            )
          }
          {
            isRegistered && (
              <Button
                color='danger'
                variant='solid'
                onClick={handleUnregister}
                loading={loading}
              >
                {e('unregisterDeepLink')}
              </Button>
            )
          }
        </div>
      </Tooltip>
    </div>
  )
}
