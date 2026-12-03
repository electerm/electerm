import {
  Button,
  Form,
  Select
} from 'antd'
import { RobotOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { useSettingsLocale } from '../setting-panel/settings-antd-locale'
import generate from '../../common/uid'
import InputAutoFocus from '../common/input-auto-focus'
import QuickCommandSteps from './quick-commands-list-form'
import { defaultStepDelay, stepSendsEnter } from '../../common/quick-command-steps'
import QuickCommandAiEditor from './quick-command-ai-editor'
import ResponsiveTabs from '../common/responsive-tabs'
import { isAIDisabled } from '../../common/ai-feature'
import deepCopy from 'json-deep-copy'
import templates from './templates'
import HelpIcon from '../common/help-icon'

const FormItem = Form.Item
const { Option } = Select
const manualTab = 'qm-form-manual'
const aiTab = 'qm-form-ai'
const e = window.translate

function getInitialValues (data) {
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

export default function QuickCommandForm ({
  formData, quickCommandTags = [], onSave, children, requireCommand
}) {
  const locale = useSettingsLocale(window.store.config.language || window.initLanguage)
  const [form] = Form.useForm()
  const [initialValues] = useState(() => getInitialValues(formData))
  const [tab, setTab] = useState(manualTab)

  function handleSubmit (values) {
    onSave(deepCopy({ ...values, inputOnly: false }))
  }

  // AI generated quick command: write it into the same form (so the user can
  // review/edit it) and jump back to the manual tab, where the save button is
  function handleAiGenerated (data) {
    const update = {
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
  const manualPane = (
    <>
      <FormItem
        label={e('quickCommandName')}
        rules={[{ max: 60 }, { required: true }]}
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
      <FormItem>
        <p>
          <Button
            type='primary'
            htmlType='submit'
          >{e('save')}
          </Button>
        </p>
      </FormItem>
      <p>
        <b className='mg1r'>{e('templates')}:</b>
        <span className='mg1r'>{templatesStr}</span>
        <HelpIcon
          link={wiki}
        />
      </p>
    </>
  )
  const tabsProps = {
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
          ? <QuickCommandAiEditor onChange={handleAiGenerated} />
          : manualPane
      }
    </>
  )
  return (
    <Form
      form={form}
      validateMessages={locale.Form.defaultValidateMessages}
      onFinish={handleSubmit}
      className='form-wrap pd2l'
      layout='vertical'
      initialValues={initialValues}
    >
      {aiDisabled ? manualPane : aiPane}
    </Form>
  )
}
