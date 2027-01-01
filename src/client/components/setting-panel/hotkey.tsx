import { useEffect, useState } from 'react'
import type { StoreConfig } from '../../types/platform'
import message from '../common/message'
import ShortcutEdit from '../shortcuts/shortcut-editor'
import { isShortcutTaken } from '../shortcuts/shortcut-utils'
import { fromAccelerator, readNativeKeyLayout, toAccelerator } from '../shortcuts/native-hotkey'
import './setting.styl'

type KeyLayout = Awaited<ReturnType<typeof readNativeKeyLayout>>

interface HotkeyProps {
  hotkey: StoreConfig['hotkey']
  onSaveConfig: (patch: { hotkey: string }) => void
}

export default function HotkeySetting ({ hotkey, onSaveConfig }: HotkeyProps) {
  const [layout, setLayout] = useState<KeyLayout>()
  useEffect(() => {
    let latest = 0
    async function refresh () {
      const request = ++latest
      const layout = await readNativeKeyLayout()
      if (request === latest) setLayout(layout)
    }
    refresh()
    const keyboard = navigator.keyboard
    keyboard?.addEventListener?.('layoutchange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      latest++
      keyboard?.removeEventListener?.('layoutchange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [hotkey])

  function save (name: 'hotkey', shortcut: string, recordedLayout: KeyLayout) {
    setLayout(recordedLayout)
    const accelerator = toAccelerator(shortcut, { layout: recordedLayout })
    if (!accelerator) return message.error(window.translate('hotkeyNotOk'))
    return onSaveConfig({ [name]: accelerator })
  }

  return (
    <ShortcutEdit
      data={{ name: 'hotkey', shortcut: fromAccelerator(hotkey, { layout }) }}
      updateConfig={save}
      isTaken={(combo: string, layout: KeyLayout) => isShortcutTaken(combo, layout, { bindingName: 'hotkey' })}
      handleClear={() => onSaveConfig({ hotkey: '' })}
      renderClear
    />
  )
}
