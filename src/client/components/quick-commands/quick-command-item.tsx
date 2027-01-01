/**
 * quick commands footer selection
 */

import {
  PureComponent, type DragEventHandler
} from 'react'
import {
  Button,
  Dropdown,
  Tooltip
} from 'antd'
import {
  CaretRightOutlined,
  CodeOutlined,
  EditOutlined
} from '@ant-design/icons'
import type { CommandStep, StoreState } from '../../store/init-state'
import type { DataId } from '../../common/bookmark-types'
import classNames from 'classnames'

const e = window.translate

function stepLabel (step: CommandStep) {
  if (step.type === 'key') {
    return e('key')
  }
  if (step.type === 'wait') {
    return e('waitForText')
  }
  if (step.type === 'prompt') {
    return e('askForInput')
  }
  return e('command')
}

function stepValue (step: CommandStep) {
  if (step.type === 'key') {
    return (step.key || '') + ((step.repeat ?? 1) > 1 ? ' ×' + step.repeat : '')
  }
  return step.type === 'wait' || step.type === 'prompt' ? step.text : step.command
}

interface Props {
  item: StoreState['quickCommands'][number]
  onSelect(id: DataId): void
  draggable: boolean
  handleDragOver: DragEventHandler
  handleDragStart: DragEventHandler
  handleDragEnter: DragEventHandler
  handleDragLeave: DragEventHandler
  handleDrop: DragEventHandler
}

export default class QuickCommandsItem extends PureComponent<Props, { menuOpen: boolean, tipOpen: boolean }> {
  state = {
    menuOpen: false,
    tipOpen: false
  }

  // the tooltip would otherwise sit on top of the right-click menu
  handleMenuOpenChange = (menuOpen: boolean) => {
    this.setState({ menuOpen, tipOpen: false })
  }

  handleTipOpenChange = (tipOpen: boolean) => {
    this.setState({ tipOpen })
  }

  handleSelect = () => {
    this.props.onSelect(
      this.props.item.id
    )
  }

  handleMenu = ({ key }: { key: string }) => {
    const { id } = this.props.item
    if (key === 'run') {
      this.handleSelect()
    } else if (key === 'runInTabs') {
      window.store.openQmRunInTabs(id)
    } else if (key === 'edit') {
      window.store.editQuickCommandItem(id)
    }
  }

  menuItems () {
    return [
      {
        key: 'run',
        icon: <CaretRightOutlined />,
        label: e('execute')
      },
      {
        key: 'runInTabs',
        icon: <CodeOutlined />,
        label: e('runInTerminals')
      },
      {
        key: 'edit',
        icon: <EditOutlined />,
        label: e('edit')
      }
    ]
  }

  renderTooltip () {
    const { name, commands, shortcut, inputOnly } = this.props.item
    return (
      <div className='qm-tooltip-content'>
        {
          name && (
            <div className='qm-tooltip-title'>{name}</div>
          )
        }
        {
          commands && commands.length > 0 && (
            <ul className='qm-tooltip-cmd-list'>
              {
                commands.map((c, i) => (
                  <li key={i} className='qm-tooltip-cmd-item'>
                    {
                      c.name && (
                        <div className='qm-tooltip-cmd-name'>
                          <span className='qm-tooltip-label'>{e('name')}:</span>
                          <span className='qm-tooltip-value'>{c.name}</span>
                        </div>
                      )
                    }
                    <div className='qm-tooltip-cmd-text'>
                      <span className='qm-tooltip-label'>{stepLabel(c)}:</span>
                      <code className='qm-tooltip-value'>
                        {stepValue(c)}
                      </code>
                    </div>
                    {
                      Number(c.delay) > 0 && (
                        <div className='qm-tooltip-cmd-delay'>
                          <span className='qm-tooltip-label'>{e('delay')}:</span>
                          <span className='qm-tooltip-value'>{c.delay}ms</span>
                        </div>
                      )
                    }
                  </li>
                ))
              }
            </ul>
          )
        }
        {
          (shortcut || inputOnly) && (
            <div className='qm-tooltip-meta'>
              {
                shortcut && (
                  <div>
                    <span className='qm-tooltip-label'>{e('settingShortcuts')}:</span>
                    <span className='qm-tooltip-value'>{shortcut}</span>
                  </div>
                )
              }
              {
                inputOnly && (
                  <div>[{e('inputOnly')}]</div>
                )
              }
            </div>
          )
        }
      </div>
    )
  }

  render () {
    const { name, id } = this.props.item
    const {
      draggable,
      handleDragOver,
      handleDragStart,
      handleDragEnter,
      handleDragLeave,
      handleDrop
    } = this.props
    const cls = classNames('qm-item mg1r mg1b')
    const btnProps = {
      className: cls,
      onClick: this.handleSelect,
      'data-id': id,
      'data-numeric-id': typeof id === 'number' ? true : undefined,
      draggable,
      'data-touch-drag': draggable ? 'command' : undefined,
      'data-touch-menu': true,
      onDragOver: handleDragOver,
      onDragStart: handleDragStart,
      onDragEnter: handleDragEnter,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop
    }
    return (
      <Dropdown
        trigger={['contextMenu']}
        menu={{ items: this.menuItems(), onClick: this.handleMenu }}
        onOpenChange={this.handleMenuOpenChange}
      >
        <Tooltip
          open={this.state.tipOpen && !this.state.menuOpen}
          onOpenChange={this.handleTipOpenChange}
          title={this.renderTooltip()}
          placement='top'
          mouseEnterDelay={0.5}
          classNames={{ root: 'qm-tooltip-overlay' }}
        >
          <Button
            key={id}
            {...btnProps}
          >
            {name}
          </Button>
        </Tooltip>
      </Dropdown>
    )
  }
}
