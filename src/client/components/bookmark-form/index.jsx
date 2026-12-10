/**
 * Config-driven bookmark form (drop-in replacement)
 */
import { PureComponent } from 'react'
import { Radio, Button, Select } from 'antd'
import {
  settingMap,
  connectionMap,
  terminalSerialType,
  terminalWebType,
  terminalRdpType,
  terminalVncType,
  terminalLocalType,
  terminalTelnetType,
  terminalFtpType,
  newBookmarkIdPrefix,
  terminalSpiceType
} from '../../common/constants'
import { createTitleWithTag } from '../../common/create-title'
import { LoadingOutlined, BookOutlined, RobotOutlined } from '@ant-design/icons'
import sessionConfig from './config/session-config'
import renderForm from './render-form'
import AIBookmarkForm from './ai-bookmark-form'
import CopyBookmark from './copy-bookmark'
import { sshFormValues } from '../../common/ssh-auth-fields.js'
import { isAIDisabled } from '../../common/ai-feature'
import './bookmark-form.styl'

const e = window.translate

export default class BookmarkIndex2 extends PureComponent {
  constructor (props) {
    super(props)
    let initType = props.formData.type
    if (![
      terminalTelnetType,
      terminalWebType,
      terminalLocalType,
      terminalSerialType,
      terminalRdpType,
      terminalVncType,
      terminalFtpType,
      terminalSpiceType
    ].includes(initType)) {
      initType = connectionMap.ssh
    }
    const v = this.getInitAiModeState()
    this.state = {
      ready: v,
      bookmarkType: initType,
      aiMode: v
    }
  }

  componentDidMount () {
    this.timer = setTimeout(() => {
      this.setState({ ready: true })
    }, 75)
  }

  componentWillUnmount () {
    clearTimeout(this.timer)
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

  handleChange = (bookmarkType) => {
    this.setState({ bookmarkType })
  }

  // the form instance lives in FormRenderer, the copy menu lives in the header
  handleFormReady = (form) => {
    this.form = form
  }

  // same shape the form submits: saved bookmark + what is currently typed
  getFormValues = () => {
    const { formData } = this.props
    if (!this.form) return { ...formData }
    const values = this.form.getFieldsValue()
    return this.state.bookmarkType === connectionMap.ssh
      ? sshFormValues(this.form, values, formData)
      : { ...formData, ...values }
  }

  handleCancelAiMode = () => {
    this.setState({ aiMode: false })
  }

  handleToggleAIMode = () => {
    if (window.store.aiConfigMissing()) {
      window.store.toggleAIConfig()
      return
    }
    this.setState(prev => ({ aiMode: !prev.aiMode }))
  }

  renderTypes (bookmarkType, isNew, keys) {
    if (!isNew || this.state.aiMode) return null
    const filtered = window.et && Array.isArray(window.et.supportSessionTypes)
      ? keys.filter(k => window.et.supportSessionTypes.includes(k))
      : keys
    const options = filtered.map(value => ({
      value,
      label: value === connectionMap.ssh ? 'Ssh/Sftp' : e(value)
    }))
    const label = e('type')
    if (this.props.isMobile) {
      return (
        <Select
          aria-label={label}
          prefix={label}
          className='width-100'
          size='large'
          options={options}
          value={bookmarkType}
          virtual={false}
          onChange={this.handleChange}
        />
      )
    }
    return (
      <Radio.Group
        aria-label={label}
        optionType='button'
        buttonStyle='solid'
        size='small'
        className='bf-pills bf-types'
        options={options}
        value={bookmarkType}
        onChange={event => this.handleChange(event.target.value)}
      />
    )
  }

  renderTitle (formData, isNew) {
    if (isNew) return null
    const txt = createTitleWithTag(formData)
    return (
      <span className='bf-title-tag' title={txt}>
        {txt}
      </span>
    )
  }

  renderAIButton (isNew) {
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
    const { ready, bookmarkType } = this.state
    if (!ready) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    const isNew = id.startsWith(newBookmarkIdPrefix)
    const keys = Object.keys(sessionConfig)
    return (
      <div className='form-wrap bookmark-form-wrap pd1x'>
        <div className='form-title bf-header'>
          <div className='bf-heading'>
            <h2 className='bf-title'>
              <BookOutlined />
              <span>
                {((!isNew ? e('edit') : e('new')) + ' ' + e(settingMap.bookmarks))}
              </span>
              {this.renderTitle(formData, isNew)}
            </h2>
            <div className='bf-heading-actions'>
              {this.renderAIButton(isNew)}
              <CopyBookmark getValues={this.getFormValues} />
            </div>
          </div>
          {this.renderTypes(bookmarkType, isNew, keys)}
        </div>
        {this.renderForm()}
      </div>
    )
  }
}
