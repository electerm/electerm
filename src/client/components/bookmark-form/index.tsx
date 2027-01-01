/**
 * Config-driven bookmark form (drop-in replacement)
 */
import { PureComponent } from 'react'
import { Radio, Button, type RadioChangeEvent } from 'antd'
import type { BookmarkEditorProps, BookmarkForm, BookmarkConfigs } from '../../types/bookmark-form'
import type { ConnectionType } from '../../common/constants/connection'
import {
  settingMap,
  connectionMap,
  isNewBookmarkId
} from '../../common/constants'
import createTitle, { createTitleWithTag } from '../../common/create-title'
import { BookOutlined, RobotOutlined } from '@ant-design/icons'
import protocolsByType from './config/session-config'
import renderForm from './render-form'
import AIBookmarkForm from './ai-bookmark-form'
import CopyBookmark from './copy-bookmark'
import { bookmarkFormValues } from './common/init-values.ts'
import { isAIDisabled } from '../../common/ai-feature'
import './bookmark-form.styl'

const e = window.translate
const sessionConfig: BookmarkConfigs = protocolsByType

function isProtocol (value: unknown): value is ConnectionType {
  return typeof value === 'string' && Object.hasOwn(sessionConfig, value)
}

const protocols = Object.keys(sessionConfig).filter(isProtocol)

interface State {
  bookmarkType: ConnectionType
  aiMode: boolean
}

export default class BookmarkIndex extends PureComponent<BookmarkEditorProps, State> {
  declare timer1?: ReturnType<typeof setTimeout>
  declare form?: BookmarkForm | null

  constructor (props: BookmarkEditorProps) {
    super(props)
    const initial = props.formData.type
    this.state = {
      bookmarkType: isProtocol(initial) ? initial : connectionMap.ssh,
      aiMode: this.getInitAiModeState()
    }
  }

  componentWillUnmount () {
    clearTimeout(this.timer1)
  }

  getInitAiModeState () {
    if (isAIDisabled()) {
      return false
    }
    const v = window.et.openBookmarkWithAIMode
    if (v !== true) {
      return false
    }
    this.timer1 = setTimeout(() => {
      delete window.et.openBookmarkWithAIMode
    }, 1000)

    return true
  }

  handleChange = (event: RadioChangeEvent) => {
    const value: unknown = event.target.value
    if (isProtocol(value)) this.setState({ bookmarkType: value })
  }

  // the form instance lives in FormRenderer, the copy menu lives in the header
  handleFormReady = (form: BookmarkForm | null) => {
    this.form = form
  }

  // same shape the form submits: saved bookmark + what is currently typed
  getFormValues = () => {
    const { formData } = this.props
    if (!this.form) return { ...formData }
    const values = this.form.getFieldsValue()
    return bookmarkFormValues(sessionConfig[this.state.bookmarkType], this.form, values, formData)
  }

  handleCancelAiMode = () => {
    this.setState({ aiMode: false })
  }

  handleToggleAIMode = () => {
    this.setState(prev => ({ aiMode: !prev.aiMode }))
  }

  renderTypes (bookmarkType: ConnectionType, isNew: boolean) {
    if (!isNew || this.state.aiMode) return null
    const supported = window.et.supportSessionTypes
    const filtered = protocols.filter(k =>
      (!sessionConfig[k].desktopOnly || !window.et.isWebApp) &&
      (!Array.isArray(supported) || supported.includes(k))
    )
    const options = filtered.map(value => ({
      value,
      label: sessionConfig[value].label || e(value)
    }))
    return (
      <Radio.Group
        aria-label={e('type')}
        optionType='button'
        buttonStyle='solid'
        size='small'
        className='bf-pills bf-types'
        options={options}
        value={bookmarkType}
        onChange={this.handleChange}
      />
    )
  }

  renderTitle (formData: BookmarkEditorProps['formData'], isNew: boolean) {
    if (isNew) return null
    return (
      <span className='bf-title-tag' title={createTitle(formData)}>
        {createTitleWithTag(formData)}
      </span>
    )
  }

  renderAIButton (isNew: boolean) {
    if (!isNew || this.state.aiMode || isAIDisabled()) {
      return null
    }
    return (
      <Button
        size='small'
        className='create-ai-btn'
        icon={<RobotOutlined />}
        onClick={this.handleToggleAIMode}
      >
        {e('createBookmarkByAI')}
      </Button>
    )
  }

  renderAiForm () {
    return (
      <AIBookmarkForm
        onCancel={this.handleCancelAiMode}
      />
    )
  }

  renderForm () {
    const { bookmarkType, aiMode } = this.state
    if (aiMode) {
      return this.renderAiForm()
    }
    return renderForm(bookmarkType, this.props, this.handleFormReady)
  }

  render () {
    const { formData } = this.props
    const { id = '' } = formData
    const { type } = this.props
    if (type !== settingMap.bookmarks) return null
    const { bookmarkType } = this.state
    const isNew = isNewBookmarkId(id)
    return (
      <div className='form-wrap bookmark-form-wrap pd1x'>
        <div className='form-title bf-header'>
          <div className='bf-heading'>
            <h2 className='bf-title'>
              <BookOutlined />
              <span>
                {isNew ? e('newBookmark') : `${e('edit')} ${e(settingMap.bookmarks)}`}
              </span>
              {this.renderTitle(formData, isNew)}
            </h2>
            <div className='bf-heading-actions'>
              {this.renderAIButton(isNew)}
              <CopyBookmark getValues={this.getFormValues} />
            </div>
          </div>
          {this.renderTypes(bookmarkType, isNew)}
        </div>
        {this.renderForm()}
      </div>
    )
  }
}
