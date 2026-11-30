import { useRef, useState } from 'react'
import { Button, Input, Form, Flex } from 'antd'
import {
  BgColorsOutlined,
  FontSizeOutlined,
  RobotOutlined,
  SkinOutlined
} from '@ant-design/icons'
import message from '../common/message'
import {
  convertTheme,
  convertThemeToText,
  exportTheme,
  validateThemeText,
  themeFromText
} from '../../common/terminal-theme'
import { defaultThemeId, defaultThemeLightId } from '../../common/theme-defaults'
import generate from '../../common/uid'
import { isAIDisabled } from '../../common/ai-feature'
import Link from '../common/external-link'
import InputAutoFocus from '../common/input-auto-focus'
import ResponsiveTabs from '../common/responsive-tabs'
import ThemePicker from './theme-editor'
import ThemeAiEditor from './theme-ai-editor'
import Upload from '../common/upload'
import './theme-form.styl'

const { TextArea } = Input
const FormItem = Form.Item
const e = window.translate

export default function ThemeForm (props) {
  const [form] = Form.useForm()
  const [txt, setTxt] = useState(convertThemeToText(props.formData))
  const [editor, setEditor] = useState('theme-editor-color-picker')
  const action = useRef('submit')
  function exporter () {
    exportTheme(props.formData.id)
  }
  function saveOnly () {
    action.current = 'saveOnly'
    form.submit()
  }
  function applyOnly () {
    props.store.setTheme(props.formData.id)
  }
  async function validateInput (_, value) {
    validateThemeText(value)
    setTxt(value)
  }

  async function handleSubmit (res) {
    if (!res.themeText) {
      res.themeText = txt
    }
    const { formData } = props
    const {
      themeName,
      themeText
    } = res
    const update = themeFromText(themeName, themeText)
    const update1 = {
      ...update,
      id: generate()
    }
    if (formData.id) {
      props.store.editTheme(formData.id, update)
    } else {
      props.store.addTheme(update1)
      props.store.storeAssign({
        item: update1
      })
    }
    if (action.current !== 'saveOnly') {
      props.store.setTheme(
        formData.id || update1.id
      )
    }
    message.success(e('saved'))
    action.current = 'submit'
  }

  function renderSrc (type) {
    if (type === 'iterm') {
      const url = `https://github.com/mbadolato/iTerm2-Color-Schemes/blob/master/electerm/${encodeURIComponent(themeName)}.txt`
      return (
        <FormItem>
          <span className='mg1r'>src:</span>
          <Link
            className='wordbreak'
            to={url}
          >{url}
          </Link>
        </FormItem>
      )
    }
    return null
  }

  async function beforeUpload (file) {
    const txt = file.fileContent !== undefined
      ? file.fileContent
      : await window.fs.readFile(file.filePath)
    const { name, themeConfig, uiThemeConfig } = convertTheme(txt)
    const tt = convertThemeToText({
      themeConfig, uiThemeConfig
    })
    form.setFieldsValue({
      themeName: name,
      themeText: tt
    })
    setTxt(tt)
  }

  function handleAiGenerated (text) {
    form.setFieldsValue({
      themeText: text
    })
    setTxt(text)
    // jump to the text editor so the user can review/adjust the result
    setEditor('theme-editor-txt')
  }

  function renderFuncs (id) {
    if (!id) {
      return null
    }
    // every theme that exists can be applied from the form, including the ones
    // that cannot be edited (the built-in defaults, the iterm themes). There
    // "apply" is the only thing to do, so it is the primary button; on an
    // editable theme the primary action stays "save and apply" below and this
    // one only switches to the theme as saved
    return (
      <FormItem>
        <Button
          type={disabled ? 'primary' : 'default'}
          className='mg1r mg1b'
          onClick={applyOnly}
        >
          {e('apply')}
        </Button>
        <Button
          type='dashed'
          onClick={exporter}
        >
          {e('export')}
        </Button>
      </FormItem>
    )
  }

  function onPickerChange (value, name) {
    const realName = name.includes('terminal:')
      ? name.replace('terminal:', '')
      : name
    const text = form.getFieldValue('themeText')
    const obj = convertTheme(text)
    if (obj.themeConfig[realName]) {
      obj.themeConfig[realName] = value
    } else if (obj.uiThemeConfig[realName]) {
      obj.uiThemeConfig[realName] = value
    }
    form.setFieldsValue({
      themeText: convertThemeToText(obj)
    })
    setTxt(convertThemeToText(obj))
  }

  function renderTxt () {
    return (
      <FormItem
        noStyle
        name='themeText'
        hasFeedback
        rules={[{
          max: 1000, message: '1000 chars max'
        }, {
          required: true,
          message: 'theme config required'
        }, {
          validator: validateInput
        }]}
      >
        <TextArea rows={33} disabled={disabled} />
      </FormItem>
    )
  }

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
  const isDefaultTheme = id === defaultThemeId || id === defaultThemeLightId
  const disabled = readonly || isDefaultTheme
  const pickerProps = {
    onChange: onPickerChange,
    themeText: txt,
    disabled
  }
  // icon + label, the label text is hidden by css on narrow screens so the
  // three editor tabs always fit, the title keeps it discoverable
  function renderTabLabel (icon, text) {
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
    ...(!isAIDisabled()
      ? [{
          key: 'theme-editor-ai',
          label: renderTabLabel(<RobotOutlined className='mg1r' />, 'AI')
        }]
      : [])
  ]
  const tabsProps = {
    activeKey: editor,
    onChange: setEditor,
    size: 'small',
    items: tabItems
  }
  return (
    <Form
      onFinish={handleSubmit}
      form={form}
      initialValues={initialValues}
      className={editor}
      name='terminal-theme-form'
      layout='vertical'
    >
      <div className='mg1b alignright'>
        <Link to='https://theme.electerm.org'>
          <SkinOutlined className='mg1r' />https://theme.electerm.org
        </Link>
      </div>
      {renderFuncs(id)}
      <FormItem
        label={e('themeName')}
        hasFeedback
        name='themeName'
        rules={[{
          max: 30, message: '30 chars max'
        }, {
          required: true, message: 'theme name required'
        }]}
      >
        <InputAutoFocus
          selectall='yes'
          disabled={disabled}
        />
      </FormItem>
      <FormItem>
        <Flex
          className='mg1b'
          justify='space-between'
          align='center'
          wrap='wrap'
          gap={8}
        >
          <span>{e('themeConfig')}</span>
          <Upload
            beforeUpload={beforeUpload}
            fileList={[]}
          >
            <Button
              type='dashed'
              disabled={disabled}
            >
              {e('importFromFile')}
            </Button>
          </Upload>
        </Flex>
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
      {
        disabled
          ? null
          : (
            <FormItem>
              <p>
                <Button
                  type='primary'
                  htmlType='submit'
                  className='mg1r mg1b'
                >{e('saveAndApply')}
                </Button>
                <Button
                  type='dashed'
                  className='mg1r mg1b'
                  onClick={saveOnly}
                >{e('save')}
                </Button>
              </p>
            </FormItem>
            )
      }
      {
        renderSrc(type)
      }
    </Form>
  )
}
