import { AutoComplete, Button, Input, Space } from 'antd'
import { useState } from 'react'
import { chooseSaveDirectory } from '../../common/choose-save-folder'
import { regexHelpLink, terminalTypes } from '../../common/constants'
import defaultSettings from '../../common/default-setting'
import FontSelect from '../common/font-select'
import KeywordForm from './keywords-form'
import KeywordsTransport from './keywords-transport'
import TerminalBackgroundConfig from './terminal-bg-config'
import LogDirectory from './log-directory'

const e = window.translate
const backgroundKeys = Object.keys(defaultSettings).filter(key =>
  key.startsWith('terminalBackground') && key !== 'terminalBackgroundImagePath'
)

function DownloadDirectory ({ value, onChange, ...props }) {
  async function choose () {
    const directory = await chooseSaveDirectory({
      defaultPath: value,
      noBrowserTransfer: true
    }).catch(window.store.onError)
    if (directory) onChange(directory)
  }
  return (
    <Space.Compact block>
      <Input
        {...props} allowClear value={value} placeholder={`${e('default')}: ${e('ask')}`}
        onChange={event => onChange(event.target.value)}
      />
      <Button onClick={choose}>{e('chooseFolder')}</Button>
    </Space.Compact>
  )
}

function TerminalKeywords ({ config, store, save }) {
  const [revision, setRevision] = useState(0)
  return (
    <>
      <KeywordsTransport store={store} resetKeywordForm={() => setRevision(n => n + 1)} />
      <KeywordForm
        key={revision}
        formData={{ keywords: config.keywords ?? [] }}
        submit={save} themeConfig={store.getThemeConfig()}
      />
    </>
  )
}

export default function terminalGroups ({ config, store, save }) {
  const change = (key, value) => save({ [key]: value })
  return [
    {
      title: e('settingsAppearance'),
      rows: [
        {
          key: 'fontFamily',
          wide: true,
          render: props => (
            <FontSelect
              id={props.id}
              value={props.value.split(/, */).filter(Boolean)}
              onChange={fonts => props.onChange(fonts.join(', '))}
            />
          )
        },
        'fontSize', 'cursorStyle', 'cursorBlink',
        {
          key: 'terminalBackgroundImagePath',
          label: e('terminalBackgroundImage'),
          wide: true,
          extraKeys: backgroundKeys,
          aliases: [
            'opacity', 'blur', 'brightness', 'grayscale', 'contrast',
            'coverMode', 'editWithTextEditor', 'tabNumber', 'randomShape'
          ].map(e),
          render: () => (
            <TerminalBackgroundConfig
              config={config} isGlobal name='terminalBackgroundImagePath'
              batchUpdate={save} onChangeValue={(value, key) => change(key, value)}
            />
          )
        }
      ]
    },
    {
      title: e('settingsKeyboardAndMouse'),
      rows: [
        'rightClickBehavior', 'rightClickSelectsWord', 'mouseEventsRequireAlt',
        'copyWhenSelect', 'disableConfirmForLargeClipboardContent', 'ctrlOrMetaOpenTerminalLink',
        'dragDropBehavior',
        { key: 'backspaceMode', label: e('terminalBackSpaceMode') },
        { key: 'shiftEnterMode', label: 'Shift+Enter', placeholder: e('examples') + ' · \\n (↵)' },
        'terminalWordSeparator'
      ]
    },
    {
      title: e('sessions'),
      rows: [
        {
          key: 'terminalType',
          label: e('defaultTerminalType'),
          render: props => <AutoComplete {...props} options={terminalTypes.map(value => ({ value }))} />
        },
        { key: 'startDirectoryLocal', label: `${e('startDirectory')} (${e('local')})` },
        {
          key: 'terminalDownloadDirectory',
          label: `sz / tsz ${e('downloadToSelectedFolder')}`,
          aliases: ['ZMODEM', 'trzsz'],
          render: props => <DownloadDirectory {...props} />
        },
        'showCmdSuggestions', 'sftpPathFollowSsh', 'sshSftpSplitView', 'autoReconnectTerminal',
        'restoreTerminalSessionOnReload', 'useTerminalControlledTitle',
        // Label stays English until the key exists in electerm-locales.
        { key: 'unseenTabOutput', label: 'Unseen output in tabs', aliases: ['activity', 'unread', 'dot'] },
        { key: 'remoteMonitorBarEnabled', label: e('monitorBar') },
        // Label stays English until the key exists in electerm-locales.
        { key: 'terminalBell', label: 'Terminal bell', aliases: ['bell', 'BEL', 'notification'] },
        { key: 'scrollback', label: e('scrollBackDesc'), step: 200 },
        'scrollOnEraseInDisplay', 'rendererType'
      ]
    },
    {
      title: e('keywordsHighlight'),
      rows: [{
        key: 'keywords',
        label: e('keyword'),
        wide: true,
        help: regexHelpLink,
        aliases: [e('supportRegexp'), e('presets')],
        render: () => <TerminalKeywords config={config} store={store} save={save} />
      }]
    },
    {
      title: e('settingsSessionLogs'),
      rows: [
        'saveTerminalLogToFile', 'addTimeStampToTermLog',
        {
          key: 'sessionLogPath',
          label: e('terminalLogPath'),
          wide: true,
          render: props => <LogDirectory {...props} store={store} />
        }
      ]
    }
  ]
}
