import { Component } from 'react'
import { autoRun, action } from '@electerm/manate'
import { refsStatic } from '../common/ref'
import type { DataId } from '../../common/bookmark-types'
import type { FileTransfer } from '../../models/transfer'

type Operation =
  | ['moveTop' | 'delete', DataId]
  | ['update', DataId, Partial<FileTransfer>]
  | ['insert', FileTransfer]

export default class Queue extends Component {
  queue: Operation[] = []
  currentRun: ReturnType<typeof autoRun> | null = null
  declare processing?: boolean
  readonly id = 'transfer-queue'

  constructor (props: object) {
    super(props)
    refsStatic.add(this.id, this)
  }

  componentWillUnmount () {
    if (this.currentRun) {
      this.currentRun.stop()
    }
  }

  addToQueue = (...args: Operation) => {
    this.queue.push(args)
    this.processQueue()
  }

  processQueue = async () => {
    if (this.processing) return
    const args = this.queue.shift()
    if (!args) return
    this.processing = true

    await this.executeOperation(...args)
      .catch((error) => {
        console.error('Error processing operation:', error)
      })
    this.processing = false
    this.processQueue()
  }

  executeOperation = (...args: Operation) => {
    return new Promise<void>(resolve => {
      const { fileTransfers } = window.store
      const [operation, target, updateObj] = args
      const id = operation === 'insert' ? target.id : target
      let completed = false
      const end = () => {
        if (completed) {
          return
        }
        completed = true
        this.currentRun?.stop()
        this.currentRun = null
        resolve()
      }

      // Determine if this is a simple operation (same-side cp) vs a file transfer
      const isTransferInit = updateObj && updateObj.inited === true

      // For file transfers, set up autoRun before modifying data
      if (isTransferInit) {
        this.currentRun = autoRun(() => {
          checkCompletion()
        })
        this.currentRun.start()

        // Use setTimeout for transfer operations to give autoRun time to initialize
        setTimeout(() => {
          applyChanges()
        }, 1)
      } else {
        // For same-side operations, just apply changes immediately
        applyChanges()
        if (completed) return

        // Wait for the store only if the change wasn't visible synchronously.
        this.currentRun = autoRun(() => {
          checkCompletion()
        })
        this.currentRun.start()
      }

      function applyChanges () {
        if (operation === 'update') {
          const index = fileTransfers.findIndex(t => t.id === id)
          if (index < 0) {
            return end()
          }
          Object.assign(fileTransfers[index], updateObj)
        } else if (operation === 'delete') {
          const index = fileTransfers.findIndex(t => t.id === id)
          if (index < 0) {
            return end()
          }
          fileTransfers.splice(index, 1)
        } else if (operation === 'insert') {
          fileTransfers.push(target)
        } else if (operation === 'moveTop') {
          // New moveTop operation - wrapped with action
          action(() => {
            const index = fileTransfers.findIndex(t => t.id === id)
            if (index < 0 || index === 0) {
              return end() // Already at top or doesn't exist
            }
            const transfer = fileTransfers[index]
            fileTransfers.splice(index, 1) // Remove from current position
            fileTransfers.unshift(transfer) // Add to the beginning
          })()
        }

        // Progress and delete updates are synchronous store mutations.
        // Resolve them here so the queue cannot stall waiting for another reaction.
        if (!isTransferInit) {
          checkCompletion()
        }
      }

      function checkCompletion () {
        if (operation === 'update') {
          const index = window.store.fileTransfers.findIndex(t => t.id === id)
          const updatedTransfer = index >= 0 ? window.store.fileTransfers[index] : null

          if (updatedTransfer && updateObj) {
            const keys = Object.keys(updateObj) as (keyof FileTransfer)[]
            const allUpdated = keys.every(key => {
              const updatedValue = updatedTransfer[key]
              const expectedValue = updateObj[key]

              if (expectedValue && typeof expectedValue === 'object') {
                return updatedValue !== undefined
              }
              return updatedValue === expectedValue
            })

            if (allUpdated) {
              end()
            }
          }
        } else if (operation === 'delete') {
          const stillExists = window.store.fileTransfers.some(t => t.id === id)
          if (!stillExists) {
            end()
          }
        } else if (operation === 'insert') {
          const exists = window.store.fileTransfers.some(t => t.id === id)
          if (exists) {
            end()
          }
        } else if (operation === 'moveTop') {
          const index = window.store.fileTransfers.findIndex(t => t.id === id)
          if (index === 0) {
            end()
          }
        }
      }
    })
  }

  render () {
    return null // This component doesn't render anything
  }
}
