import { Input, Select, Space, Switch } from 'antd'
import { MoonOutlined, SunOutlined } from '@ant-design/icons'
import { isWin, proxyHelpLink } from '../../common/constants'
import createEditLangLink from '../../common/create-lang-edit-link'
import { uiThemes } from '../../common/setting-options'
import isColorDark from '../../common/is-color-dark'
import Link from '../common/external-link'
import {
  CUSTOM_EDITOR_AUTO_OPEN_LS_KEY, CUSTOM_EDITOR_COMMAND_LS_KEY,
  useCustomEditorAutoOpen, useCustomEditorCommand
} from '../text-editor/custom-editor'
import { TransferPreference } from '../sidebar/transfer-options'
import DeepLinkControl from './deep-link-control'
import ExplorerContextMenu from './explorer-context-menu'
import InstallCommand from './install-command'
import HotkeySetting from './hotkey'
import LoginPassword from './login-password'
import StartSession from './start-session-select'

const e = window.translate

function EditorCommand ({ id }) {
  const [command, setCommand] = useCustomEditorCommand()
  return <Input id={id} value={command} onChange={event => setCommand(event.target.value)} />
}

function EditorAutoOpen ({ id }) {
  const [autoOpen, setAutoOpen] = useCustomEditorAutoOpen()
  return <Switch id={id} checked={autoOpen} onChange={setAutoOpen} />
}

export default function commonGroups ({ config, store, save }) {
  const zh = /^zh/i.test(config.language || window.initLanguage)
  const desktop = !window.et.isWebApp
  function shell (key, platform) {
    const args = key + 'Args'
    const argumentsLabel = e('settingsArguments')
    return {
      key,
      label: platform,
      aliases: ['shell', e('runInCommandLine'), argumentsLabel],
      wide: true,
      extraKeys: [args],
      render: props => (
        <div className='settings-shell'>
          <Input {...props} onChange={event => props.onChange(event.target.value)} />
          <Select
            mode='tags' aria-label={platform + ' · ' + argumentsLabel} placeholder={argumentsLabel}
            value={config[args] || []} onChange={v => save({ [args]: v })}
          />
        </div>
      )
    }
  }
  return [
    {
      title: e('settingsAppearance'),
      rows: [
        {
          key: 'theme',
          label: e('uiThemes'),
          render: props => (
            <Select
              {...props} popupMatchSelectWidth={false}
              options={uiThemes(store).map(({ id, name, uiThemeConfig }) => ({
                value: id,
                label: <>{isColorDark(uiThemeConfig.main) ? <MoonOutlined /> : <SunOutlined />} {name}</>
              }))}
            />
          )
        },
        {
          key: 'language',
          render: props => (
            <Space>
              <Select
                {...props} popupMatchSelectWidth={false}
                options={(window.et.langs || []).map(({ id, name }) => ({ value: id, label: name }))}
              />
              <Link to={createEditLangLink(props.value)}>{e('edit')}</Link>
            </Space>
          )
        },
        { key: 'leftSideBarIcons', wide: true },
        { key: 'opacity', step: 0.05 },
        'useSystemTitleBar', 'screenReaderMode'
      ]
    },
    {
      title: e('settingsStartup'),
      rows: [
        'restoreSessionOnStart',
        {
          key: 'onStartSessions',
          label: e('onStartBookmarks'),
          hidden: config.restoreSessionOnStart,
          wide: true,
          render: props => (
            <StartSession
              {...{
                bookmarks: store.bookmarks,
                bookmarkGroups: store.bookmarkGroups,
                workspaces: store.workspaces,
                onStartSessions: props.value
              }}
              onChangeStartSessions={v => props.onChange(v ?? [])}
            />
          )
        },
        { key: 'initDefaultTabOnStart', hidden: config.restoreSessionOnStart },
        'checkUpdateOnStart', 'allowMultiInstance', 'confirmBeforeExit'
      ]
    },
    {
      title: e('sessions'),
      rows: [
        { key: 'enableGlobalProxy', label: `${e('global')} ${e('proxy')}`, help: proxyHelpLink },
        { key: 'proxy', placeholder: 'socks5://127.0.0.1:1080' },
        { key: 'sshReadyTimeout', step: 200, label: e('timeoutDesc') },
        { key: 'keepaliveInterval', step: 1000, label: e('keepaliveIntervalDesc') + ' (ms)' },
        'keyword2FA'
      ]
    },
    {
      title: 'SFTP',
      rows: [
        'showHiddenFilesOnSftpStart', 'autoRefreshWhenSwitchToSftp',
        'moveLocalFilesToTrash',
        {
          key: 'sftpFileSizeUnit',
          label: e('size'),
          aliases: ['MB', 'MiB', 'bytes']
        }
      ]
    },
    {
      title: `SFTP · ${e('fileTransfers')}`,
      rows: [
        {
          key: 'openTransferOnDrop',
          label: zh ? '拖入文件上传时打开传输窗口' : 'Open transfers on upload drop',
          render: ({ id }) => <TransferPreference id={id} name='autoOpen' zh={zh} />
        },
        {
          key: 'transferCloseDelay',
          label: zh ? '传输列表清空后自动关闭' : 'Close after queue empties',
          render: ({ id }) => <TransferPreference id={id} name='delay' zh={zh} />
        }
      ]
    },
    {
      title: `SFTP · ${e('editWithTextEditor')}`,
      rows: [
        desktop && {
          key: CUSTOM_EDITOR_COMMAND_LS_KEY,
          label: e('editorTip'),
          aliases: ['external editor'],
          render: props => <EditorCommand id={props.id} />
        },
        desktop && {
          key: CUSTOM_EDITOR_AUTO_OPEN_LS_KEY,
          label: e('autoOpen'),
          aliases: ['external editor'],
          render: props => <EditorAutoOpen id={props.id} />
        }
      ]
    },
    {
      title: `${e('layout')} · ${e('keyboardShortcuts')}`,
      rows: [
        {
          key: 'hotkey',
          label: e('hotkeyDesc'),
          render: () => <HotkeySetting hotkey={config.hotkey} onSaveConfig={save} />
        },
        'switchTabOnHover', 'tabDoubleClickAction', 'doubleClickToOpenBookmark',
        'disableTabIndex', 'onlyShowTitleInTab',
        'disableShortcutBar', 'autoDistributeTabsWhenLayoutChange'
      ]
    },
    {
      title: e('command'),
      rows: [shell('execWindows', 'Windows'), shell('execMac', 'macOS'), shell('execLinux', 'Linux')]
    },
    {
      title: e('settingsPrivacy'),
      rows: [
        'hideIP', 'disableConnectionHistory', 'disableTransferHistory',
        desktop && { key: 'loginPassword', render: props => <LoginPassword id={props.id} /> }
      ]
    },
    {
      title: e('advanced'),
      rows: [
        { key: 'customCss', wide: true, multiline: true, help: 'https://github.com/electerm/electerm/wiki/Custom-CSS-examples' },
        { key: 'debug', label: e('troubleShoot') + ' (DEBUG)' }, 'disableDeveloperTool',
        desktop && {
          key: 'registerDeepLink',
          aliases: [e('unregisterDeepLink')],
          render: () => <DeepLinkControl />
        },
        desktop && isWin && {
          key: 'addToContextMenu',
          label: e('context'),
          aliases: ['Windows Explorer', 'Electerm', e('install'), e('uninstall')],
          selfLabeled: true,
          render: () => <ExplorerContextMenu />
        },
        desktop && {
          key: 'installCommand',
          label: `${e('command')} · electerm (PATH)`,
          aliases: [e('install'), e('uninstall')],
          wide: true,
          selfLabeled: true,
          render: () => <InstallCommand />
        }
      ]
    }
  ]
}
