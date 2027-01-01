import type { CSSProperties } from 'react'
import { logoPath3 } from '../../common/constants'
import { refsStatic } from '../common/ref'

const watermark: CSSProperties & { '--ai-watermark': string } = { '--ai-watermark': `url(${logoPath3})` }

const examples = [
  'Explain current terminal output',
  'Why did this command fail?',
  'Write a script to clean up old log files'
]

// These examples require tools available in Agent mode.
const agentExamples = [
  'Export all SSH bookmarks with a private key',
  'Create a midnight-blue terminal theme',
  'Create a quick command to show disk usage'
]

function useExample (text: string) {
  const inst = refsStatic.get('AIChat')
  if (inst) {
    inst.setPrompt(text)
  }
}

export default function AiChatEmpty ({ isAgent }: { isAgent: boolean }) {
  const list = isAgent ? [...examples, ...agentExamples] : examples
  return (
    <div className='ai-chat-empty'>
      <div className='ai-chat-empty-inner'>
        <div
          className='ai-chat-watermark'
          style={watermark}
        />
        <div className='ai-chat-empty-title'>Ask AI about your terminal</div>
        <div className='ai-chat-empty-hint'>
          Explain output, debug errors, or switch to Agent to let AI run commands
        </div>
        <div className='ai-chat-empty-examples'>
          {list.map(t => (
            <div
              key={t}
              className='ai-chat-empty-example'
              onClick={() => useExample(t)}
            >
              {t}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
