/**
 * Layout and Workspace menu dropdown component
 */

import { useState } from 'react'
import { Dropdown, Tabs } from 'antd'
import {
  AppstoreOutlined,
  LayoutOutlined
} from '@ant-design/icons'
import LayoutSelect from './layout-select'
import WorkspaceSelect from './workspace-select'
import HelpIcon from '../common/help-icon'
import { workspaceHelpLink } from '../../common/constants/links'

const e = window.translate

export default function LayoutMenu (props: { layout: string }) {
  const { layout } = props
  const [activeTab, setActiveTab] = useState('layout')

  const tabItems = [
    {
      key: 'layout',
      label: (
        <span>
          <LayoutOutlined /> {e('layout')}
        </span>
      )
    },
    {
      key: 'workspaces',
      label: (
        <span>
          <AppstoreOutlined /> {e('workspaces')}
          <HelpIcon link={workspaceHelpLink} />
        </span>
      )
    }
  ]

  const dropdownContent = (
    <div className='layout-workspace-dropdown'>
      <Tabs
        items={tabItems}
        size='small'
        activeKey={activeTab}
        onChange={setActiveTab}
      />
      {activeTab === 'layout'
        ? <LayoutSelect layout={layout} />
        : <WorkspaceSelect store={window.store} />}
    </div>
  )

  return (
    <Dropdown
      popupRender={() => dropdownContent}
      placement='bottomLeft'
      trigger={['click']}
    >
      <span className='tabs-dd-icon layout-dd-icon' title={e('layout')}>
        <LayoutOutlined />
      </span>
    </Dropdown>
  )
}
