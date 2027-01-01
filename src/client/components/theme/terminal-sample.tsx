import { Tag } from 'antd'
import type { ThemeColors } from '../../types/theme-panel'

const e = window.translate

export default function TerminalSample ({ colors }: { colors: ThemeColors }) {
  const { uiThemeConfig, themeConfig: palette } = colors
  const prompt = (
    <>
      <span style={{ color: palette.green }}>electerm</span>
      <span style={{ color: palette.blue }}> ~/projects </span>
      <span style={{ color: palette.magenta }}>❯ </span>
    </>
  )
  return (
    <div
      className='theme-terminal-sample'
      style={{ backgroundColor: uiThemeConfig.main, color: palette.foreground }}
    >
      <Tag className='theme-sample-tag'>{e('preview')}</Tag>
      <div className='theme-sample-output'>
        <div>{prompt}ls -F</div>
        <div>
          <span style={{ color: palette.brightBlue }}>src/ </span>
          <span style={{ color: palette.cyan }}> docs/ </span>
          <span style={{ color: palette.yellow }}> build.sh* </span>
          README.md
        </div>
        <div>{prompt}<span className='theme-sample-cursor' style={{ backgroundColor: palette.cursor }} /></div>
      </div>
    </div>
  )
}
