/**
 * Batch Operation Editor Component
 * Self-contained workflow editor: handles execute, external editors, and progress logs
 */
import { type ChangeEvent, useCallback, useState, useEffect } from 'react'
import { Button, Flex } from 'antd'
import {
  PlayCircleOutlined
} from '@ant-design/icons'
import SimpleEditor from '../text-editor/simple-editor'
import EditWithCustomEditor from '../text-editor/edit-with-custom-editor'
import { openWatchedEditor } from '../text-editor/custom-editor'
import BatchOpAlert from './batch-op-alert'
import BatchOpLogs from './batch-op-logs'
import message from '../common/message'
import { refsStatic } from '../common/ref'
import generate from '../../common/uid'
import { errorText } from '../../common/error-text'
import { safeGetItem, safeSetItem } from '../../common/safe-local-storage'
import type { IpcListener } from '../../types/ipc'
import type { InstalledWidget } from '../../types/widgets'

const batchOpEditorKey = 'batch-op-editor-content'
// Remote paths live under their own directory and the download goes to a
// differently named local file: when the target host is localhost (or the ssh
// server runs on the same machine) a shared /tmp path would make the cleanup
// steps delete the file the download step just produced.
const workflowExample = `[
  {
    "name": "Connect SSH",
    "action": "connect",
    "params": {
      "host": "192.168.1.100",
      "port": 22,
      "username": "root",
      "authType": "password",
      "password": "your_password"
    }
  },
  {
    "name": "Create 5M Test File",
    "action": "command",
    "afterDelay": 500,
    "prevDelay": 500,
    "command": "mkdir -p /tmp/electerm-batch-op && rm -f /tmp/electerm-batch-op/test_5m_file.bin /tmp/electerm-batch-op/test_log.log && (fallocate -l 5M /tmp/electerm-batch-op/test_5m_file.bin || dd if=/dev/zero of=/tmp/electerm-batch-op/test_5m_file.bin bs=1M count=5) && echo '[LOG] Created 5M test file at $(date)' >> /tmp/electerm-batch-op/test_log.log"
  },
  {
    "name": "Log creation",
    "action": "command",
    "command": "ls -la /tmp/electerm-batch-op/test_5m_file.bin >> /tmp/electerm-batch-op/test_log.log 2>&1 && echo '[LOG] File size logged at $(date)' >> /tmp/electerm-batch-op/test_log.log"
  },
  {
    "name": "Download 5M File",
    "action": "sftp_download",
    "afterDelay": 200,
    "remotePath": "/tmp/electerm-batch-op/test_5m_file.bin",
    "localPath": "/tmp/electerm-batch-op-local.bin"
  },
  {
    "name": "Log after download",
    "action": "command",
    "afterDelay": 200,
    "command": "echo '[LOG] Download complete at $(date)' >> /tmp/electerm-batch-op/test_log.log"
  },
  {
    "name": "Delete Remote 5M File",
    "action": "command",
    "afterDelay": 200,
    "command": "rm /tmp/electerm-batch-op/test_5m_file.bin && echo '[LOG] Deleted remote 5M file at $(date)' >> /tmp/electerm-batch-op/test_log.log"
  },
  {
    "name": "Upload Downloaded File to Remote",
    "action": "sftp_upload",
    "afterDelay": 200,
    "localPath": "/tmp/electerm-batch-op-local.bin",
    "remotePath": "/tmp/electerm-batch-op/test_5m_file_uploaded.bin"
  },
  {
    "name": "Log after upload",
    "action": "command",
    "afterDelay": 200,
    "command": "echo '[LOG] Upload complete at $(date)' >> /tmp/electerm-batch-op/test_log.log"
  },
  {
    "name": "Verify and clean up",
    "action": "command",
    "command": "ls -la /tmp/electerm-batch-op/test_5m_file_uploaded.bin >> /tmp/electerm-batch-op/test_log.log 2>&1 && rm -f /tmp/electerm-batch-op/test_5m_file*.bin && echo '[LOG] Cleaned up at $(date)' >> /tmp/electerm-batch-op/test_log.log"
  }
]`

function getDefaultValue () {
  const saved = safeGetItem(batchOpEditorKey)
  if (saved) return saved
  return workflowExample
}

export default function BatchOpEditor ({ widget }: { widget: Pick<InstalledWidget, 'id'> }) {
  const [value, setValue] = useState(getDefaultValue)
  const [executing, setExecuting] = useState(false)

  useEffect(() => {
    const v = getDefaultValue()
    if (v) setValue(v)
  }, [widget?.id])

  useEffect(() => {
    safeSetItem(batchOpEditorKey, value)
  }, [value])

  const handleExecute = async () => {
    if (!value || executing) return
    setExecuting(true)
    const runner = refsStatic.get('batch-op-runner')
    runner?.reset()
    refsStatic.get('batch-op-logs')?.setLogs({ steps: [], currentIndex: 0, status: 'running' })
    try {
      let workflows: unknown
      try {
        workflows = JSON.parse(value)
        if (!Array.isArray(workflows)) throw new Error('Workflow must be an array')
      } catch (e) {
        message.error('Invalid workflow JSON: ' + errorText(e))
        refsStatic.get('batch-op-logs')?.reset()
        return
      }
      if (!runner) throw new Error('Workflow runner unavailable')
      await runner.executeWorkflow(workflows)
      message.success('Workflow execution completed')
    } catch (err) {
      const reason = errorText(err)
      if (reason !== 'Workflow aborted') {
        message.error('Workflow execution failed: ' + reason)
      }
    } finally {
      setExecuting(false)
    }
  }

  const handleTemplate = useCallback(() => {
    setValue(workflowExample)
  }, [])

  const handleEditWithSystemEditor = useCallback(async () => {
    if (!window.fs.writeFile || !window.fs.openFile) return
    const id = generate()
    const tempPath = window.pre.resolve(window.pre.tempDir, `electerm-batch-op-${id}.json`)
    await window.fs.writeFile(tempPath, value)
    window.pre.runGlobalAsync('watchFile', tempPath)
    window.fs.openFile(tempPath).catch(window.store.onError)
    window.pre.showItemInFolder(tempPath)
    const onFileChange: IpcListener<'file-change'> = (e, text) => {
      setValue(text)
      window.pre.ipcOffEvent('file-change', onFileChange)
      window.fs.unlink?.(tempPath).catch(console.log)
    }
    window.pre.ipcOnEvent('file-change', onFileChange)
  }, [value])

  const handleEditWithCustom = useCallback(async (editorCommand: string) => {
    if (!window.fs.writeFile) return
    const id = generate()
    const tempPath = window.pre.resolve(window.pre.tempDir, `electerm-batch-op-${id}.json`)
    await window.fs.writeFile(tempPath, value)
    try {
      await openWatchedEditor(tempPath, editorCommand, value)
    } catch (err) {
      if (!window.pre.isWin) throw err
      window.store.onError(err)
      return
    }
    const onFileChange: IpcListener<'file-change'> = (e, text) => {
      setValue(text)
      window.pre.ipcOffEvent('file-change', onFileChange)
      window.fs.unlink?.(tempPath).catch(console.log)
    }
    window.pre.ipcOnEvent('file-change', onFileChange)
  }, [value])

  function handleChange (e: ChangeEvent<globalThis.HTMLTextAreaElement>) {
    setValue(e.target.value)
  }

  return (
    <div className='batch-op-editor'>
      <BatchOpAlert />
      <Flex className='mg2y' gap='small'>
        <Button onClick={handleTemplate} type='dashed'>
          Load Template
        </Button>
        <Button
          onClick={handleExecute}
          type='primary'
          loading={executing}
          disabled={executing}
          icon={<PlayCircleOutlined />}
        >
          Execute Workflow
        </Button>
      </Flex>
      <SimpleEditor
        value={value}
        onChange={handleChange}
      />
      {!window.et.isWebApp && (
        <div className='pd1t pd2b'>
          <Button
            type='primary'
            className='mg1r mg1b'
            onClick={handleEditWithSystemEditor}
          >
            {window.translate('editWithSystemEditor')}
          </Button>
          <EditWithCustomEditor
            loading={executing}
            editWithCustom={handleEditWithCustom}
          />
        </div>
      )}
      <BatchOpLogs />
    </div>
  )
}
