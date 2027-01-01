/**
 * btns
 */

import { CloseOutlined, MinusOutlined } from '@ant-design/icons'
import { auto } from '@electerm/manate/react'
import * as appWindow from '../../services/window.ts'
import type { ClientStore } from '../../types/platform'
import {
  isMacJs
} from '../../common/constants'

const e = window.translate

interface Props {
  store: Pick<ClientStore, 'isMaximized' | 'isSystemTitleBar'>
}

export default auto(function WindowControl (props: Props) {
  const {
    isMaximized
  } = props.store
  if (props.store.isSystemTitleBar || isMacJs) {
    return null
  }
  const minimize = () => {
    appWindow.minimize()
  }
  const maximize = () => {
    appWindow.maximize()
    window.store.isMaximized = true
  }
  const unmaximize = () => {
    appWindow.unmaximize()
    window.store.isMaximized = false
  }
  const closeApp = () => {
    window.store.exit()
  }
  return (
    <div className='window-controls'>
      <div className='window-control-box window-control-minimize' onClick={minimize}>
        <MinusOutlined title={e('minimize')} className='iblock font12 widnow-control-icon' />
      </div>
      <div
        className='window-control-box window-control-maximize'
        onClick={
          isMaximized ? unmaximize : maximize
        }
      >
        <span
          title={
            isMaximized ? e('unmaximize') : e('maximize')
          }
          className={
            'iblock font12 icon-maximize widnow-control-icon ' +
              (isMaximized ? 'is-max' : 'not-max')
          }
        />
      </div>
      <div className='window-control-box window-control-close' onClick={closeApp}>
        <CloseOutlined title={e('close')} className='iblock font12 widnow-control-icon' />
      </div>
    </div>
  )
})
