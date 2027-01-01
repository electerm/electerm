import { numberedTabCombos } from './terminal-key-combo.ts'
import { isMacJs } from '../../common/platform.ts'

const keyLabels: Record<string, string> = { alt: isMacJs ? '⌥' : 'Alt', ctrl: 'Ctrl', meta: isMacJs ? '⌘' : 'Meta', shift: 'Shift', '1-9': '1–9' }

interface Definition {
  name: `${'app' | 'terminal'}_${string}`
  shortcut: string
  shortcutMac: string
  label?: string
  labelSuffix?: string
  hidden?: boolean
  readonly?: boolean
  skipMac?: boolean
  options?: { value: string, label: string }[]
}

export default function shortcutsDefaultsGen () {
  return [
    {
      name: 'app_closeCurrentTab',
      shortcut: 'alt+w',
      shortcutMac: 'alt+w'
    },
    {
      name: 'app_mouseWheelDownCloseTab',
      shortcut: 'mouseWheel',
      shortcutMac: 'mouseWheel',
      readonly: true
    },
    {
      name: 'app_reloadCurrentTab',
      shortcut: 'alt+r',
      shortcutMac: 'alt+r'
    },
    {
      name: 'app_reloadAll',
      shortcut: 'alt+y',
      shortcutMac: 'alt+y'
    },
    {
      name: 'app_cloneToNextLayout',
      shortcut: 'alt+/',
      shortcutMac: 'alt+/'
    },
    {
      name: 'app_duplicateTab',
      shortcut: 'alt+c',
      shortcutMac: 'alt+c'
    },
    {
      // unbound by default, users set it in the shortcut settings
      name: 'app_stopQuickCommand',
      shortcut: '',
      shortcutMac: ''
    },
    {
      name: 'app_newBookmark',
      shortcut: 'ctrl+n',
      shortcutMac: 'meta+n'
    },
    {
      name: 'app_newTab',
      shortcut: 'alt+q',
      shortcutMac: 'alt+q'
    },
    {
      name: 'app_toggleAddBtn',
      shortcut: 'alt+n',
      shortcutMac: 'alt+n'
    },
    {
      name: 'app_togglefullscreen',
      shortcut: 'alt+f',
      shortcutMac: 'alt+f'
    },
    {
      name: 'app_zoomin',
      shortcut: 'ctrl+=',
      shortcutMac: 'meta+='
    },
    {
      name: 'app_zoomout',
      shortcut: 'ctrl+-',
      shortcutMac: 'meta+-'
    },
    {
      name: 'app_prevTab',
      shortcut: 'ctrl+shift+tab',
      shortcutMac: 'ctrl+shift+tab'
    },
    {
      name: 'app_nextTab',
      shortcut: 'ctrl+tab',
      shortcutMac: 'ctrl+tab'
    },
    {
      name: 'terminal_clear',
      shortcut: 'ctrl+l,ctrl+shift+l',
      shortcutMac: 'meta+l'
    },
    // {
    //   name: 'terminal_selectAll',
    //   shortcut: 'ctrl+a,ctrl+shift+a',
    //   shortcutMac: 'meta+a',
    //   skipMac: true,
    //   readonly: true
    // },
    {
      name: 'terminal_copy',
      shortcut: 'ctrl+c,ctrl+shift+c',
      shortcutMac: 'meta+c',
      skipMac: true,
      readonly: true
    },
    {
      name: 'terminal_paste',
      shortcut: 'ctrl+v,ctrl+shift+v',
      shortcutMac: 'meta+v',
      readonly: true
    },
    {
      name: 'terminal_search',
      shortcut: 'ctrl+f',
      shortcutMac: 'meta+f'
    },
    {
      name: 'terminal_pasteSelected',
      shortcut: 'alt+insert',
      shortcutMac: 'alt+insert'
    },
    {
      name: 'terminal_showNormalBuffer',
      shortcut: 'ctrl+ArrowUp',
      shortcutMac: 'meta+↑'
    },
    {
      name: 'terminal_zoominTerminal',
      label: 'zoomin',
      shortcut: 'ctrl+▲',
      shortcutMac: 'meta+▲'
    },
    {
      name: 'terminal_zoomoutTerminal',
      label: 'zoomout',
      shortcut: 'ctrl+▼',
      shortcutMac: 'meta+▼'
    },
    {
      name: 'terminal_syncSftpPath',
      label: 'sftpPathFollowSsh',
      shortcut: 'alt+shift+f11',
      shortcutMac: 'alt+shift+f11'
    },
    {
      name: 'app_switchToTab',
      label: 'tabNumber',
      labelSuffix: ' (1–9)',
      shortcut: 'alt+1-9',
      shortcutMac: 'alt+1-9',
      options: [...numberedTabCombos.keys()].map(value => ({
        value,
        label: value.split('+').map(key => keyLabels[key]).join('+')
      })).concat({ value: '', label: 'Not set' })
    }
  ] satisfies Definition[]
}

export type ShortcutName = ReturnType<typeof shortcutsDefaultsGen>[number]['name']
export type ShortcutDefinition = Definition & { name: ShortcutName }
