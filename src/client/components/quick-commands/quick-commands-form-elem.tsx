import {
  Button,
  Form,
  Select,
  type TabsProps
} from 'antd'
import { RobotOutlined } from '@ant-design/icons'
import { useId, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import generate from '../../common/uid'
import InputAutoFocus from '../common/input-auto-focus'
import QuickCommandSteps from './quick-commands-list-form'
import { defaultStepDelay, stepSendsEnter } from '../../common/quick-command-steps'
import QuickCommandAiEditor, { type GeneratedQuickCommand } from './quick-command-ai-editor'
import ResponsiveTabs from '../common/responsive-tabs'
import { isAIDisabled } from '../../common/ai-feature'
import deepCopy from 'json-deep-copy'
import templates from './templates'
import HelpIcon from '../common/help-icon'
import type { QuickCommand } from '../../store/init-state'

const FormItem = Form.Item
const { Option } = Select
const manualTab = 'qm-form-manual'
const aiTab = 'qm-form-ai'
const e = window.translate

function getInitialValues (data: QuickCommand): QuickCommand {
  let commands = data.commands
  if (!commands || (!commands.length && data.command)) {
    commands = [{
      command: data.command || '',
      id: generate(),
      delay: data.command ? defaultStepDelay : 0
    }]
  }
  return {
    name: data.name,
    shortcut: data.shortcut,
    labels: data.labels || [],
    commands: commands.map(step => {
      if (step.type && step.type !== 'command') {
        return { ...step }
      }
      return { ...step, type: 'command', enter: stepSendsEnter(step, data) }
    })
  }
}

interface Props {
  formData: QuickCommand
  quickCommandTags?: readonly string[]
  onSave: (update: QuickCommand) => void
  children?: ReactNode
  requireCommand?: boolean
  disableSubmit?: boolean
  saveContainer?: globalThis.HTMLElement | null
  onMissingAIConfig?: () => void
}

export default function QuickCommandForm ({
  formData, quickCommandTags = [], onSave, children, requireCommand, disableSubmit, saveContainer, onMissingAIConfig
}: Props) {
  const formId = useId()
  const [form] = Form.useForm<QuickCommand>()
  const [initialValues] = useState(() => getInitialValues(formData))
  const [tab, setTab] = useState(manualTab)

  function handleSubmit (values: QuickCommand) {
    if (!disableSubmit) onSave(deepCopy({ ...values, inputOnly: false }))
  }

  // AI generated quick command: write it into the same form (so the user can
  // review/edit it) and jump back to the manual tab, where the save button is
  function handleAiGenerated (data: GeneratedQuickCommand) {
    const update: QuickCommand = {
      name: data.name,
      commands: (data.commands || []).map(c => ({
        ...c,
        // the step rows read the type: an AI step is a command step
        type: c.type || 'command',
        enter: !data.inputOnly
      }))
    }
    if (data.labels.length) {
      update.labels = data.labels
    }
    form.setFieldsValue(update)
    setTab(manualTab)
  }

  const templatesStr = templates.map(t => {
    return `{{${t}}}`
  }).join(', ')
  const wiki = 'https://github.com/electerm/electerm/wiki/quick-command-templates'
  const aiDisabled = isAIDisabled()
  const saveButton = (
    <Button type='primary' htmlType='submit' form={formId} block={!!saveContainer} disabled={disableSubmit}>
      {e('save')}
    </Button>
  )
  const manualPane = (
    <>
      <FormItem
        label={e('quickCommandName')}
        rules={[{
          max: 60, message: '60 chars max'
        }, {
          required: true, message: 'Name required'
        }]}
        hasFeedback
        name='name'
      >
        <InputAutoFocus />
      </FormItem>
      <QuickCommandSteps form={form} requireCommand={requireCommand} />
      <FormItem
        name='labels'
        label={e('labels')}
      >
        <Select
          mode='tags'
        >
          {
            quickCommandTags.map(q => {
              return (
                <Option value={q} key={'qmt-' + q}>
                  {q}
                </Option>
              )
            })
          }
        </Select>
      </FormItem>
      {children}
      {saveContainer
        ? createPortal(saveButton, saveContainer)
        : <FormItem>{saveButton}</FormItem>}
      <p>
        <b className='mg1r'>{e('templates')}:</b>
        <span className='mg1r'>{templatesStr}</span>
        <HelpIcon
          link={wiki}
        />
      </p>
    </>
  )
  const tabsProps: TabsProps = {
    activeKey: tab,
    onChange: setTab,
    className: 'qm-form-tabs',
    size: 'small',
    items: [
      {
        key: manualTab,
        label: e('quickCommand')
      },
      ...(!aiDisabled
        ? [{
            key: aiTab,
            label: (
              <span className='qm-form-tab-ai'>
                <RobotOutlined className='mg1r' />
                AI
              </span>
            )
          }]
        : [])
    ]
  }
  const aiPane = (
    <>
      <ResponsiveTabs {...tabsProps} />
      {
        tab === aiTab
          ? <QuickCommandAiEditor onChange={handleAiGenerated} onMissingAIConfig={onMissingAIConfig} />
          : manualPane
      }
    </>
  )
  return (
    <Form
      id={formId}
      form={form}
      onFinish={handleSubmit}
      className='form-wrap pd2l'
      layout='vertical'
      initialValues={initialValues}
    >
      {aiDisabled ? manualPane : aiPane}
    </Form>
  )
}
