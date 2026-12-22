/**
 * confirm modal for transfer conflict
 *
 */

import { Component } from 'react'
import { Button, Checkbox } from 'antd'
import Modal from '../common/modal'
import { ConflictSummary, DecisionTitle } from '../sftp/file-decision'
import {
  fileActions
} from '../../common/constants'
import { refsStatic, refsTransfers } from '../common/ref'

const e = window.translate

export default class ConfirmModalStore extends Component {
  constructor (props) {
    super(props)
    this.state = {
      transferToConfirm: null
    }
    this.queue = []
    this.queuedTransferIds = new Set()
    this.activeTransferId = null
    this.id = 'transfer-conflict'
    refsStatic.add(this.id, this)
  }

  addConflict = (transfer) => {
    const transferId = transfer?.id
    if (!transferId) {
      return
    }
    if (this.activeTransferId === transferId || this.queuedTransferIds.has(transferId)) {
      return
    }
    this.queue.push(transfer)
    this.queuedTransferIds.add(transferId)
    if (!this.activeTransferId) {
      this.showNext()
    }
  }

  showNext = () => {
    const next = this.queue.shift()
    if (next?.id) {
      this.queuedTransferIds.delete(next.id)
    }
    this.activeTransferId = next?.id || null
    this.setState({
      applyAll: false,
      transferToConfirm: next
    })
  }

  act = (action) => {
    if (!this.state.transferToConfirm) {
      return
    }
    const { id, transferBatch } = this.state.transferToConfirm
    const toAll = action.includes('All')
    const policy = toAll ? action.replace('All', '') : action
    const trid = `tr-${transferBatch}-${id}`
    const doFilter = toAll && transferBatch

    // For "All" actions, update all existing transfers in the same batch
    if (doFilter) {
      // Update all existing transfers with same batch ID in DOM
      const prefix = `tr-${transferBatch}-`
      const pendingConflictIds = new Set([
        id,
        ...this.queue
          .filter(d => d.transferBatch === transferBatch)
          .map(d => d.id)
      ])
      for (const [key, r] of window.refsTransfers.entries()) {
        if (key.startsWith(prefix)) {
          r.resolvePolicy = policy
          const transferId = r.props.transfer?.id
          if (key !== trid && pendingConflictIds.has(transferId)) {
            r.onDecision(policy)
          }
        }
      }
      this.queue = this.queue.filter(d => d.transferBatch !== transferBatch)
    }

    // Resolve current conflict
    const currentTransfer = refsTransfers.get(trid)
    currentTransfer?.onDecision(policy)

    // Move to the next item
    this.activeTransferId = null
    this.setState({
      transferToConfirm: null
    }, this.showNext)
  }

  renderFooter () {
    const { applyAll, transferToConfirm } = this.state
    const { isDirectory } = transferToConfirm.fromFile
    const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
    const suffix = applyAll ? 'All' : ''
    return (
      <div className='conflict-actions'>
        <Checkbox checked={!!applyAll} onChange={event => this.setState({ applyAll: event.target.checked })}>
          {zh ? '应用到本批次的所有冲突' : 'Apply to all conflicts in this batch'}
        </Checkbox>
        <div>
          <Button type='text' onClick={() => this.act(fileActions['skip' + suffix])}>{e('skip' + suffix)}</Button>
          <Button onClick={() => this.act(fileActions['rename' + suffix])} title={e('renameDesc')}>
            {e('rename' + suffix)}
          </Button>
          <Button danger={!isDirectory} type='primary' onClick={() => this.act(fileActions['mergeOrOverwrite' + suffix])}>
            {e((isDirectory ? 'merge' : 'overwrite') + suffix)}
          </Button>
        </div>
      </div>
    )
  }

  render () {
    const {
      transferToConfirm
    } = this.state
    if (!transferToConfirm?.id) {
      return null
    }
    const modalProps = {
      open: true,
      width: 620,
      className: 'file-decision conflict-decision',
      maskClosable: false,
      title: <DecisionTitle directory={transferToConfirm.fromFile.isDirectory} />,
      footer: this.renderFooter(),
      onCancel: () => this.act(fileActions.cancel)
    }
    return (
      <Modal
        {...modalProps}
      >
        <ConflictSummary transfer={transferToConfirm} />
      </Modal>
    )
  }
}
