/**
 * Per-terminal log path editor
 * Reads/writes logPath on the terminal's own state via refs
 */
import { Button } from 'antd'
import message from '../common/message'
import InputConfirm from '../common/input-confirm'
import ShowItem from '../common/show-item'
import { chooseSaveDirectory } from '../../common/choose-save-folder'
import createDefaultLogPath from '../../common/default-log-path'
import { osResolve } from '../../common/resolve'

const e = window.translate

interface LogPathProps {
  pid?: string
  logPath: string
  logName: string
  logFileName?: string
  setLogPath(path: string): void
}

export default function LogPathEdit ({ logPath, logName, logFileName, setLogPath }: LogPathProps) {
  const defaultPath = createDefaultLogPath()
  const base = logPath || defaultPath
  const fileName = logFileName || (logName + '.log')
  const fullPath = osResolve(base, fileName)

  const testAndSet = async (v: string) => {
    if (v) {
      try {
        const { fs } = window
        if (!fs.touch || !fs.unlink) throw new Error('Log folder validation is unavailable')
        const uid = 'test-' + Date.now()
        const testFile = osResolve(v, uid + '.test.log')
        await fs.touch(testFile)
        await fs.unlink(testFile)
      } catch (err) {
        console.log('log path test failed', err)
        message.error('invalid log folder')
        return
      }
    }
    setLogPath(v)
  }

  const handleChange = (v: string) => {
    testAndSet(v)
  }

  const handleChooseFolder = async () => {
    const path = await chooseSaveDirectory()
    if (path) {
      handleChange(path)
    }
  }

  const handleReset = () => {
    setLogPath('')
  }

  const inputProps = {
    value: logPath,
    placeholder: defaultPath,
    onChange: handleChange,
    addonAfter: (
      <>
        <Button
          onClick={handleChooseFolder}
          className='mg1r'
          type='text'
          size='small'
        >
          {e('chooseFolder')}
        </Button>
        <Button
          size='small'
          type='text'
          onClick={handleReset}
        >
          {e('reset')}
        </Button>
      </>
    ),
    prefix: e('terminalLogPath') + ': '
  }

  return (
    <div className='pd1b'>
      <InputConfirm {...inputProps} />
      <div className='pd1t font-xs color-grey'>
        {fullPath} <ShowItem to={fullPath} />
      </div>
    </div>
  )
}
