import React from 'react'
import { writeEmitter, run } from '@electerm/manate'

type WriteListener = Parameters<typeof writeEmitter.on>[0]
type WriteLog = Parameters<WriteListener>[0]

export class Component<Props = object, State = object> extends React.Component<Props, State> {
  declare private isTrigger: ((writeLog: WriteLog) => boolean) | null
  declare private originalRender: () => React.ReactNode

  constructor (props: Props) {
    super(props)
    this.isTrigger = null
    this.originalRender = this.render
    this.render = this.autoRender

    const originalDidMount = this.componentDidMount
    this.componentDidMount = () => {
      writeEmitter.on(this.handleWrite)
      if (originalDidMount) {
        originalDidMount.call(this)
      }
    }

    const originalWillUnmount = this.componentWillUnmount
    this.componentWillUnmount = () => {
      writeEmitter.off(this.handleWrite)
      if (originalWillUnmount) {
        originalWillUnmount.call(this)
      }
    }
  }

  handleWrite = (writeLog: WriteLog) => {
    if (this.isTrigger && this.isTrigger(writeLog)) {
      this.forceUpdate()
    }
  }

  autoRender = () => {
    const [element, isTrigger] = run(() => {
      return this.originalRender()
    })
    this.isTrigger = isTrigger
    return element
  }
}
