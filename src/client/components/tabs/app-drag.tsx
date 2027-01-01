import type { CSSProperties, MouseEvent, PropsWithChildren } from 'react'
import * as appWindow from '../../services/window.ts'

export default function AppDrag (props: PropsWithChildren) {
  function canOperate (target: EventTarget) {
    if (!(target instanceof globalThis.Element)) return false
    const { classList } = target
    return classList.contains('app-drag') ||
      classList.contains('tabs-inner') ||
      classList.contains('tabs-wrapper')
  }

  function onDoubleClick (e: MouseEvent<globalThis.HTMLDivElement>) {
    e.stopPropagation()
    if (!canOperate(e.target)) {
      return
    }
    const {
      isMaximized
    } = window.store
    if (isMaximized) {
      appWindow.unmaximize()
    } else {
      appWindow.maximize()
    }
  }

  // Every window electerm draws its own title bar for is either frameless
  // (macOS/Linux) or a Windows window with the controls overlay; both have a
  // native drag region, so the OS handles the drag here.
  const style: CSSProperties & { WebkitAppRegion: 'drag' } = {
    WebkitAppRegion: 'drag'
  }

  return (
    <div
      className='app-drag'
      onDoubleClick={onDoubleClick}
      style={style}
    >
      {props.children}
    </div>
  )
}
