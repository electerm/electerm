import { useRef, useState, type ReactNode } from 'react'
import { Button, Input, Form, Flex, type TabsProps } from 'antd'
import {
  BgColorsOutlined,
  FontSizeOutlined,
  ExportOutlined,
  ImportOutlined,
  RobotOutlined,
  SkinOutlined
} from '@ant-design/icons'
import message from '../common/message'
import {
  convertTheme,
  convertThemeToText,
  exportTheme,
  maxThemeNameLength,
  validateThemeText,
  themeFromText
} from '../../common/terminal-theme'
import { defaultThemeId, defaultThemeLightId } from '../../common/theme-defaults'
import generate from '../../common/uid'
import { applyOnlineTheme, themeUrl } from '../../common/online-themes'
import { isAIDisabled } from '../../common/ai-feature'
import Link from '../common/external-link'
import InputAutoFocus from '../common/input-auto-focus'
import ResponsiveTabs from '../common/responsive-tabs'
import ThemePicker from './theme-editor'
import TerminalSample from './terminal-sample'
import ThemeAiEditor from './theme-ai-editor'
import Upload, { type SelectedFile } from '../common/upload'
import type { ClientStore } from '../../types/platform'
import type { ThemeItem } from '../../types/theme-panel'
import './theme-form.styl'

const { TextArea } = Input
const FormItem = Form.Item
const e = window.translate

interface Props {
  store: ClientStore
  formData: ThemeItem
  applied: boolean
}

interface ThemeValues {
  themeName: string
  themeText?: string
}

export default function ThemeForm (props: Props) {
  const {
    readonly,
    id,
    type,
    name: themeName
  } = props.formData
  const initialValues = {
    themeName,
    themeText: convertThemeToText(props.formData)
  }
  const [form] = Form.useForm<ThemeValues>()
  const [txt, setTxt] = useState(initialValues.themeText)
  const [editor, setEditor] = useState('theme-editor-color-picker')
  const action = useRef<'submit' | 'saveOnly'>('submit')
  function exporter () {
    exportTheme(props.formData)
  }
  function saveOnly () {
    action.current = 'saveOnly'
    form.submit()
  }
  function applyOnly () {
    if (props.formData.type === 'online') {
      return applyOnlineTheme(props.store, props.formData)
    }
    props.store.setTheme(props.formData.id)
  }
  async function validateInput (_: unknown, value: string) {
    validateThemeText(value)
    setTxt(value)
  }

  async function changeEditor (next: string) {
    // Guard unsynced text edits only. Existing themes and picker output
    // can contain colors the stricter text validator doesn't recognize.
    if (editor === 'theme-editor-txt' && !disabled && form.getFieldValue('themeText') !== txt) {
      try {
        await form.validateFields(['themeText'])
      } catch {
        return
      }
    }
    setEditor(next)
  }

  async function handleSubmit (res: ThemeValues) {
    if (!res.themeText) {
      res.themeText = txt
    }
    const { formData } = props
    const {
      themeName,
      themeText
    } = res
    const update = { name: themeName, ...themeFromText(themeText) }
    const savedId = formData.id || generate()
    if (formData.id) {
      props.store.editTheme(formData.id, update)
    } else {
      const item = { ...update, id: savedId }
      props.store.addTheme(item)
      props.store.setSettingItem(item)
    }
    if (action.current !== 'saveOnly') {
      props.store.setTheme(savedId)
    }
    message.success(e('saved'))
    action.current = 'submit'
  }

  async function beforeUpload (file: SelectedFile) {
    const txt = file.fileContent !== undefined
      ? file.fileContent
      : await window.fs.readFile?.(file.filePath)
    if (txt === undefined) return message.error(e('error'))
    const { name, themeConfig, uiThemeConfig } = convertTheme(txt)
    const tt = convertThemeToText({
      themeConfig, uiThemeConfig
    })
    form.setFieldsValue({
      themeName: name,
      themeText: tt
    })
    setTxt(tt)
    return undefined
  }

  function handleAiGenerated (text: string) {
    form.setFieldsValue({
      themeText: text
    })
    setTxt(text)
    // jump to the text editor so the user can review/adjust the result
    setEditor('theme-editor-txt')
  }

  function onPickerChange (value: string, name: string) {
    const realName = name.includes('terminal:')
      ? name.replace('terminal:', '')
      : name
    const obj = convertTheme(txt)
    if (obj.themeConfig[realName]) {
      obj.themeConfig[realName] = value
    } else if (obj.uiThemeConfig[realName]) {
      obj.uiThemeConfig[realName] = value
    }
    const next = convertThemeToText(obj)
    form.setFieldsValue({ themeText: next })
    setTxt(next)
  }

  function renderTxt () {
    if (disabled) return <TextArea rows={33} value={initialValues.themeText} disabled />
    return (
      <FormItem
        noStyle
        name='themeText'
        hasFeedback
        rules={[{
          required: true,
          message: 'theme config required'
        }, {
          validator: validateInput
        }]}
      >
        <TextArea rows={33} />
      </FormItem>
    )
  }

  const isDefaultTheme = id === defaultThemeId || id === defaultThemeLightId
  const disabled = readonly || isDefaultTheme
  // The gallery may refresh a palette without changing the theme ID.
  const colors = convertTheme(disabled ? initialValues.themeText : txt)
  const pickerProps = {
    onChange: onPickerChange,
    colors,
    disabled
  }
  function renderTabLabel (icon: ReactNode, text: string) {
    return (
      <span className='theme-editor-tab' title={text}>
        {icon}
        <span className='theme-editor-tab-text'>{text}</span>
      </span>
    )
  }
  const tabItems = [
    {
      key: 'theme-editor-color-picker',
      label: renderTabLabel(<BgColorsOutlined className='mg1r' />, e('editWithColorPicker'))
    },
    {
      key: 'theme-editor-txt',
      label: renderTabLabel(<FontSizeOutlined className='mg1r' />, e('editWithTextEditor'))
    },
    ...(!disabled && !isAIDisabled()
      ? [{
          key: 'theme-editor-ai',
          label: renderTabLabel(<RobotOutlined className='mg1r' />, 'AI')
        }]
      : [])
  ]
  const tabsProps: TabsProps = {
    activeKey: editor,
    onChange: changeEditor,
    size: 'small',
    items: tabItems
  }
  return (
    <Form
      onFinish={handleSubmit}
      onFinishFailed={() => { action.current = 'submit' }}
      form={form}
      initialValues={initialValues}
      className={editor}
      name='terminal-theme-form'
      layout='vertical'
    >
      <div className='theme-editor-head'>
        {disabled
          ? <h2 className='elli'>{id === defaultThemeId ? e(id) : themeName}</h2>
          : (
            <FormItem
              name='themeName'
              hasFeedback
              rules={[{
                max: maxThemeNameLength, message: maxThemeNameLength + ' chars max'
              }, {
                required: true, message: 'theme name required'
              }]}
            >
              <InputAutoFocus
                aria-label={e('themeName')}
                placeholder={e('themeName')}
                selectall='yes'
              />
            </FormItem>
            )}
        <Flex gap={8} align='center' wrap='wrap'>
          {disabled && <Button icon={<ExportOutlined />} onClick={exporter}>{e('export')}</Button>}
          {id && !props.applied && (
            <Button type={disabled ? 'primary' : 'default'} onClick={applyOnly}>
              {e('apply')}
            </Button>
          )}
          {!disabled && (
            <>
              <Button onClick={saveOnly}>{e('save')}</Button>
              <Button type='primary' htmlType='submit'>{e('saveAndApply')}</Button>
            </>
          )}
        </Flex>
      </div>
      <TerminalSample colors={colors} />
      <Flex className='theme-resources' align='center' gap={12} wrap='wrap'>
        <Link to={themeUrl(props.formData.onlineId)}>
          <SkinOutlined className='mg1r' />theme.electerm.org
        </Link>
        {type === 'iterm' && (
          <Link to={`https://github.com/mbadolato/iTerm2-Color-Schemes/blob/master/electerm/${encodeURIComponent(themeName)}.txt`}>
            {e('source')}
          </Link>
        )}
        {id && !disabled && <Button size='small' icon={<ExportOutlined />} onClick={exporter}>{e('export')}</Button>}
        {!disabled && (
          <Upload beforeUpload={beforeUpload} fileList={[]}>
            <Button size='small' icon={<ImportOutlined />}>{e('importFromFile')}</Button>
          </Upload>
        )}
      </Flex>
      <FormItem>
        <ResponsiveTabs {...tabsProps} />
        {
          editor === 'theme-editor-txt'
            ? renderTxt()
            : editor === 'theme-editor-ai'
              ? (
                <ThemeAiEditor
                  onChange={handleAiGenerated}
                  disabled={disabled}
                />
                )
              : (
                <ThemePicker
                  {...pickerProps}
                />
                )
        }
      </FormItem>
    </Form>
  )
}
