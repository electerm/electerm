import { Input, Select, Space, Switch } from 'antd'
import { auto } from '@electerm/manate/react'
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
import DeepLinkControl from './deep-link-control'
import ExplorerContextMenu from './explorer-context-menu'
import InstallCommand from './install-command'
import HotkeySetting from './hotkey'
import LoginPassword from './login-password'
import StartSession from './start-session-select'
import type { ClientStore } from '../../types/platform'
import type { DataId } from '../../common/bookmark-types'
import type { ControlProps, GroupOptions, SettingRow, SettingsGroup } from '../../types/settings-page'

const e = window.translate

type Shell = 'execWindows' | 'execMac' | 'execLinux'

const ThemeSelect = auto(function ThemeSelect ({ store, ...props }: ControlProps<DataId> & { store: ClientStore }) {
  return (
    <Select
      {...props} popupMatchSelectWidth={false}
      onOpenChange={open => {
        if (open) store.fetchItermThemes().catch(store.onError)
      }}
      options={uiThemes(store).map(({ id, name, uiThemeConfig }) => ({
        value: id,
        label: <>{isColorDark(uiThemeConfig.main) ? <MoonOutlined /> : <SunOutlined />} {name}</>
      }))}
    />
  )
})

function EditorCommand ({ id }: { id: string }) {
  const [command, setCommand] = useCustomEditorCommand()
  return <Input id={id} value={command} onChange={event => setCommand(event.target.value)} />
}

function EditorAutoOpen ({ id }: { id: string }) {
  const [autoOpen, setAutoOpen] = useCustomEditorAutoOpen()
  return <Switch id={id} checked={autoOpen} onChange={setAutoOpen} />
}

export default function commonGroups ({ config, store, save }: GroupOptions): SettingsGroup[] {
  const desktop = !window.et.isWebApp
  function shell (key: Shell, platform: string): SettingRow<Shell> {
    const args = `${key}Args` as const
    const argumentsLabel = e('settingsArguments')
    return {
      key,
      label: platform,
      aliases: ['shell', e('runInCommandLine'), argumentsLabel],
      wide: true,
      extraKeys: [args],
      render: (props: ControlProps<string>) => (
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
          render: props => <ThemeSelect {...props} store={store} />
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
        'checkUpdateOnStart', 'confirmBeforeExit', 'confirmBeforeCloseTab'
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
        { key: 'tabSwitchingOrder', aliases: ['Ctrl+Tab', 'MRU'] },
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
        { key: 'customCss', wide: true, multiline: true, help: 'https://docs.electerm.org/appearance/#apply-a-small-css-change' },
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
