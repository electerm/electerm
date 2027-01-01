import {
  Form,
  InputNumber,
  Select,
  Checkbox,
  Button,
  Input,
  Tooltip,
  type FormInstance,
  type FormListFieldData,
  type FormListOperation
} from 'antd'
import {
  PlusOutlined,
  HolderOutlined,
  DeleteOutlined,
  EyeOutlined,
  EyeInvisibleOutlined,
  VerticalAlignTopOutlined,
  VerticalAlignBottomOutlined
} from '@ant-design/icons'
import HelpIcon from '../common/help-icon'
import { isDropAfterHalf, setDropIndicator, clearDropIndicator } from '../../common/drop-position'
import { keyOptions } from '../terminal/automation/key-sequences'
import generate from '../../common/uid'
import { defaultWaitTimeout, maxStepNameLength } from '../../common/quick-command-steps'
import { useRef, type DragEvent } from 'react'
import type { CommandStep, QuickCommand } from '../../store/init-state'

const FormItem = Form.Item
const FormList = Form.List
const e = window.translate

const keySelectOptions = keyOptions.map(k => ({ value: k, label: k }))

// the whole steps / recording / grouping guide, opened by the ? next to "steps"
const helpLink = 'https://github.com/electerm/electerm/wiki/quick-commands'

type StepType = NonNullable<CommandStep['type']>

export function newStep (type: StepType = 'command') {
  if (type === 'key') {
    return { id: generate(), type: 'key' as const, key: 'Enter', repeat: 1, delay: 0 }
  }
  if (type === 'wait') {
    return { id: generate(), type: 'wait' as const, text: '', timeout: defaultWaitTimeout, delay: 0 }
  }
  if (type === 'prompt') {
    return { id: generate(), type: 'prompt' as const, text: '', hidden: true, enter: true, delay: 0 }
  }
  return { id: generate(), type: 'command' as const, command: '', enter: true, delay: 0 }
}

const waitForTextLabel = () => e('waitForText')
const askForInputLabel = () => e('askForInput')

// eye button for a prompt step: hide what the user types, as for a password
function HideToggle ({ value, onChange }: { value?: boolean, onChange?: (hidden: boolean) => void }) {
  const hidden = value !== false
  const title = hidden
    ? e('hide')
    : e('show')
  return (
    <Tooltip title={title}>
      <Button
        type='text'
        icon={hidden ? <EyeInvisibleOutlined /> : <EyeOutlined />}
        onClick={() => onChange?.(!hidden)}
      />
    </Tooltip>
  )
}

interface StepDrag {
  start(ev: DragEvent, index: number): void
  over(ev: DragEvent): void
  leave(ev: DragEvent): void
  drop(ev: DragEvent, index: number): void
  end(ev: DragEvent): void
}

interface StepRowProps {
  field: FormListFieldData
  index: number
  form: FormInstance<QuickCommand>
  remove: FormListOperation['remove']
  add: (step: CommandStep, index: number) => void
  drag: StepDrag
}

// One step per row: type, name, command, key, text to wait for or question
// to ask, then Enter, repeat or timeout, and the delay before the step. Rows are dragged by the handle only, so text in
// the inputs can still be selected with the mouse.
function StepRow (props: StepRowProps) {
  const { field, index, form, remove, add, drag } = props
  const type: CommandStep['type'] = Form.useWatch(['commands', field.name, 'type'], form)
  const isKey = type === 'key'
  const isWait = type === 'wait'
  const isPrompt = type === 'prompt'
  const typeOptions: { value: StepType, label: string }[] = [
    { value: 'command', label: e('command') },
    { value: 'key', label: e('key') },
    { value: 'wait', label: waitForTextLabel() },
    { value: 'prompt', label: askForInputLabel() }
  ]
  function onTypeChange (v: StepType) {
    const step: CommandStep = form.getFieldValue(['commands', field.name]) || {}
    const next = newStep(v)
    form.setFieldValue(['commands', field.name], {
      ...next,
      id: step.id || next.id,
      name: step.name,
      delay: step.delay
    } satisfies CommandStep)
  }
  function renderValue () {
    if (isKey) {
      return (
        <FormItem name={[field.name, 'key']} noStyle>
          <Select
            showSearch
            options={keySelectOptions}
            className='width-100'
          />
        </FormItem>
      )
    }
    if (isWait) {
      return (
        <FormItem name={[field.name, 'text']} noStyle>
          <Input
            placeholder={e('waitForText')}
            className='qm-input'
            spellCheck={false}
          />
        </FormItem>
      )
    }
    if (isPrompt) {
      return (
        <div className='qm-step-prompt'>
          <FormItem name={[field.name, 'text']} noStyle>
            <Input
              placeholder={e('askForInput')}
              className='qm-input'
              spellCheck={false}
            />
          </FormItem>
          <FormItem name={[field.name, 'hidden']} noStyle>
            <HideToggle />
          </FormItem>
        </div>
      )
    }
    return (
      <FormItem name={[field.name, 'command']} noStyle>
        <Input.TextArea
          autoSize={{ minRows: 1, maxRows: 10 }}
          placeholder={e('command')}
          className='qm-input'
          spellCheck={false}
        />
      </FormItem>
    )
  }
  function renderOption () {
    if (isKey) {
      return (
        <Tooltip title={e('repeat')}>
          <FormItem name={[field.name, 'repeat']} noStyle>
            <InputNumber
              min={1}
              max={100}
              prefix='×'
              className='width-100'
            />
          </FormItem>
        </Tooltip>
      )
    }
    if (isWait) {
      return (
        <Tooltip title={e('waitTimeout')}>
          <FormItem name={[field.name, 'timeout']} noStyle>
            <InputNumber
              min={0}
              max={86400}
              placeholder={String(defaultWaitTimeout)}
              suffix='s'
              className='width-100'
            />
          </FormItem>
        </Tooltip>
      )
    }
    return (
      <FormItem
        name={[field.name, 'enter']}
        valuePropName='checked'
        noStyle
      >
        <Checkbox>{e('enter')}</Checkbox>
      </FormItem>
    )
  }
  return (
    <div
      className='qm-step-row'
      data-touch-drop='step'
      onDragOver={ev => drag.over(ev)}
      onDragLeave={ev => drag.leave(ev)}
      onDrop={ev => drag.drop(ev, index)}
      onDragEnd={ev => drag.end(ev)}
    >
      <span
        className='qm-step-drag drag'
        draggable
        data-touch-drag='step'
        data-touch-label={index + 1}
        onDragStart={ev => drag.start(ev, index)}
      >
        <HolderOutlined />
      </span>
      <span className='qm-step-index'>{index + 1}</span>
      <FormItem name={[field.name, 'type']} noStyle>
        <Select<StepType>
          className='qm-step-type'
          options={typeOptions}
          onChange={onTypeChange}
          popupMatchSelectWidth={false}
        />
      </FormItem>
      <FormItem
        name={[field.name, 'name']}
        noStyle
        rules={[{ max: maxStepNameLength, message: maxStepNameLength + ' chars max' }]}
      >
        <Input
          placeholder={e('name')}
          className='qm-step-name'
          maxLength={maxStepNameLength}
        />
      </FormItem>
      <div className='qm-step-value'>
        {renderValue()}
      </div>
      <div className='qm-step-option'>
        {renderOption()}
      </div>
      <FormItem name={[field.name, 'delay']} noStyle>
        <InputNumber
          min={0}
          max={3600000}
          step={100}
          placeholder='100'
          suffix='ms'
          className='qm-step-delay'
        />
      </FormItem>
      <span className='qm-step-ops'>
        <Button
          size='small'
          type='text'
          icon={<VerticalAlignTopOutlined />}
          title={e('insertAbove')}
          onClick={() => add(newStep(), index)}
        />
        <Button
          size='small'
          type='text'
          icon={<VerticalAlignBottomOutlined />}
          title={e('insertBelow')}
          onClick={() => add(newStep(), index + 1)}
        />
        <Button
          size='small'
          type='text'
          danger
          icon={<DeleteOutlined />}
          title={e('del')}
          onClick={() => remove(field.name)}
        />
      </span>
    </div>
  )
}

interface Props {
  form: FormInstance<QuickCommand>
  requireCommand?: boolean
}

export default function QuickCommandSteps ({ form, requireCommand }: Props) {
  const dragIndexRef = useRef<number | null>(null)

  const drag: StepDrag = {
    start (ev, index) {
      dragIndexRef.current = index
      ev.dataTransfer.effectAllowed = 'move'
      ev.dataTransfer.setData('text/plain', String(index))
      const row = ev.currentTarget.closest('.qm-step-row')
      if (row) {
        ev.dataTransfer.setDragImage(row, 10, 10)
        row.classList.add('qm-field-dragging')
      }
    },
    over (ev) {
      if (dragIndexRef.current === null) {
        return
      }
      ev.preventDefault()
      ev.dataTransfer.dropEffect = 'move'
      setDropIndicator(ev.currentTarget, isDropAfterHalf(ev, ev.currentTarget))
    },
    leave (ev) {
      clearDropIndicator(ev.currentTarget)
    },
    drop (ev, index) {
      ev.preventDefault()
      const row = ev.currentTarget
      clearDropIndicator(row)
      const dragIndex = dragIndexRef.current
      dragIndexRef.current = null
      if (dragIndex === null || dragIndex === index) {
        return
      }
      // bottom half of the row => insert after it, so the last
      // step can receive a drop (append to the end).
      const commands: CommandStep[] = [...(form.getFieldValue('commands') || [])]
      const [item] = commands.splice(dragIndex, 1)
      let insertIndex = isDropAfterHalf(ev, row) ? index + 1 : index
      if (dragIndex < insertIndex) {
        insertIndex = insertIndex - 1
      }
      commands.splice(insertIndex, 0, item)
      form.setFieldValue('commands', commands)
    },
    end (ev) {
      dragIndexRef.current = null
      ev.currentTarget.closest('.qm-step-row')?.classList.remove('qm-field-dragging')
    }
  }

  const label = (
    <div>
      {e('steps')}
      <HelpIcon
        link={helpLink}
      />
    </div>
  )
  return (
    <FormItem label={label}>
      <FormList
        name='commands'
        rules={[{
          async validator (_, steps: CommandStep[] = []) {
            if (requireCommand && !steps.length) {
              throw new Error(e('required'))
            }
            for (const step of steps) {
              if ((step.type === 'wait' && !step.text?.trim()) ||
                (requireCommand && step.type === 'command' && !step.command)) {
                throw new Error(e('required'))
              }
            }
          }
        }]}
      >
        {
          (fields, { add, remove }, { errors }) => {
            return (
              <div className='qm-steps'>
                {
                  fields.length
                    ? (
                      <div className='qm-step-row qm-step-head'>
                        <span className='qm-step-drag' />
                        <span className='qm-step-index'>#</span>
                        <span className='qm-step-type'>{e('type')}</span>
                        <span className='qm-step-name'>{e('name')}</span>
                        <span className='qm-step-value'>{e('command')} / {e('key')}</span>
                        <span className='qm-step-option' />
                        <span className='qm-step-delay'>{e('delay')}</span>
                        <span className='qm-step-ops' />
                      </div>
                      )
                    : null
                }
                {
                  fields.map((field, i) => (
                    <StepRow
                      key={field.key}
                      field={field}
                      index={i}
                      form={form}
                      remove={remove}
                      add={add}
                      drag={drag}
                    />
                  ))
                }
                <Form.ErrorList errors={errors} />
                <FormItem className='qm-step-add'>
                  <Button
                    type='dashed'
                    size='small'
                    onClick={() => add(newStep())}
                    icon={<PlusOutlined />}
                    className='mg1r'
                  >
                    {e('command')}
                  </Button>
                  <Button
                    type='dashed'
                    size='small'
                    onClick={() => add(newStep('key'))}
                    icon={<PlusOutlined />}
                    className='mg1r'
                  >
                    {e('key')}
                  </Button>
                  <Button
                    type='dashed'
                    size='small'
                    onClick={() => add(newStep('wait'))}
                    icon={<PlusOutlined />}
                    className='mg1r'
                  >
                    {waitForTextLabel()}
                  </Button>
                  <Button
                    type='dashed'
                    size='small'
                    onClick={() => add(newStep('prompt'))}
                    icon={<PlusOutlined />}
                  >
                    {askForInputLabel()}
                  </Button>
                </FormItem>
              </div>
            )
          }
        }
      </FormList>
    </FormItem>
  )
}
