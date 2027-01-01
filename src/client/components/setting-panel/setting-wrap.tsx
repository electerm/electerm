/**
 * settings page
 */

import { Component, type ComponentProps, type ReactNode } from 'react'
import Drawer from '../common/drawer'
import { CloseCircleOutlined } from '@ant-design/icons'
import AppDrag from '../tabs/app-drag'
import './setting-wrap.styl'

interface SettingWrapProps {
  visible: boolean
  hasNativeTitleStrip: boolean
  innerWidth: number
  onCancel: () => void
  children: ReactNode
}

export default class SettingWrap extends Component<SettingWrapProps> {
  renderRightClose () {
    return (
      <CloseCircleOutlined
        className='close-setting-wrap-icon close-setting-wrap'
        onClick={this.props.onCancel}
      />
    )
  }

  render () {
    const pops: ComponentProps<typeof Drawer> = {
      open: this.props.visible,
      onClose: this.props.onCancel,
      className: 'setting-wrap',
      size: this.props.innerWidth - window.store.leftSideBarWidth,
      zIndex: 888,
      placement: 'left'
    }
    return (
      <Drawer
        {...pops}
      >
        {this.renderRightClose()}
        <CloseCircleOutlined
          className='close-setting-wrap alt-close-setting-wrap'
          onClick={this.props.onCancel}
        />
        {
          this.props.hasNativeTitleStrip ? null : <AppDrag />
        }
        {this.props.children}
      </Drawer>
    )
  }
}
