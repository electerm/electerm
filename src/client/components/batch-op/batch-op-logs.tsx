import { useState, useImperativeHandle, forwardRef, useEffect } from 'react'
import { refsStatic } from '../common/ref'
import type { BatchOpProgress } from './batch-op-runner'

const STATIC_KEY = 'batch-op-logs'

export interface BatchOpLogsHandle {
  setLogs(progress: BatchOpProgress): void
  reset(): void
}

const BatchOpLogs = forwardRef<BatchOpLogsHandle>(function BatchOpLogs (_, ref) {
  const [logs, setLogsState] = useState<BatchOpProgress | null>(null)

  useImperativeHandle(ref, () => ({
    setLogs: setLogsState,
    reset: () => setLogsState(null)
  }))

  useEffect(() => {
    refsStatic.add(STATIC_KEY, {
      setLogs: setLogsState,
      reset: () => setLogsState(null)
    })
    return () => refsStatic.remove(STATIC_KEY)
  }, [])

  if (!logs || (!logs.steps.length && !logs.currentStep)) {
    return null
  }

  const statusIcon = { success: '✓', error: '✗' }

  return (
    <div className='batch-op-logs mg1t pd1 font13'>
      <div className='bold mg1b'>Execution Log</div>
      {logs.steps.map((step, i) => (
        <div key={i} className={`batch-op-log-entry ${step.status}`}>
          <span className='log-icon mg1r'>{statusIcon[step.status] || '○'}</span>
          <span className='log-name'>{step.name}</span>
          {step.status === 'error' && step.error && <span className='log-error mg1l color-red'>{step.error}</span>}
        </div>
      ))}
      {logs.status === 'running' && logs.currentStep && (
        <div className='batch-op-log-entry running'>
          <span className='log-icon mg1r'>→</span>
          <span className='log-name'>{logs.currentStep}</span>
        </div>
      )}
      {logs.status === 'completed' && (
        <div className='batch-op-log-entry completed color-green mg1t'>
          ✓ Workflow completed
        </div>
      )}
    </div>
  )
})

export default BatchOpLogs
