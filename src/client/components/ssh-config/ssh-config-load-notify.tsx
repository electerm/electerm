import { useEffect } from 'react'
import { Button } from 'antd'
import type { StoreState } from '../../store/init-state'
import { notification } from '../common/notification'
import * as ls from '../../common/safe-local-storage'
import {
  sshConfigKey,
  sshConfigLoadKey
} from '../../common/constants'

const e = window.translate

function handleLoad () {
  window.store.showSshConfigModal = true
  notification.destroy('sshConfigNotify')
}

function handleIgnore () {
  ls.setItem(sshConfigKey, 'yes')
  notification.destroy('sshConfigNotify')
}

function showNotification () {
  notification.info({
    message: e('loadSshConfigs'),
    duration: 0,
    key: 'sshConfigNotify',
    description: (
      <>
        <p>{e('sshConfigNotice')}</p>
        <Button type='primary' onClick={handleLoad} className='mg1r mg1b'>
          {e('import')}
        </Button>
        <Button onClick={handleIgnore} className='mg1r mg1b'>
          {e('ignore')}
        </Button>
      </>
    )
  })
}

type Props = Pick<StoreState, 'settingTab' | 'showModal' | 'sshConfigs'>

export default function SshConfigLoadNotify (props: Props) {
  const { settingTab, showModal, sshConfigs } = props

  useEffect(() => {
    const ignoreSshConfig = ls.getItem(sshConfigKey)
    const sshConfigLoaded = ls.getItem(sshConfigLoadKey)
    const eligible =
      ignoreSshConfig !== 'yes' &&
      settingTab === 'bookmarks' &&
      showModal &&
      sshConfigLoaded !== 'yes' &&
      window.store.hasNodePty

    if (!eligible) return
    if (sshConfigs.length) {
      showNotification()
    } else {
      window.store.fetchSshConfigItems()
    }
  }, [settingTab, showModal, sshConfigs.length])

  return null
}
