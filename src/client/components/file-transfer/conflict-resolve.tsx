/**
 * confirm modal for transfer conflict
 *
 */

import { Component } from 'react'
import { Button } from 'antd'
import Modal from '../common/modal'
import AnimateText from '../common/animate-text'
import { formatFileTime } from '../../common/time'
import { FolderOutlined, FileOutlined } from '@ant-design/icons'
import {
  fileActions
} from '../../common/constants'
import { transferBatchPrefix, transferRefId } from '../../models/transfer.ts'
import { refsStatic, refsTransfers, getTransferRef } from '../common/ref'
import type { DataId } from '../../common/bookmark-types'
import type { FileAction } from '../../common/constants/transfer'
import type { FileTransfer, TransferDecision } from '../../models/transfer'
import type { ClientStore } from '../../types/platform'

const e = window.translate

type Conflict = FileTransfer & Required<Pick<FileTransfer, 'fromFile' | 'toFile'>>
type Props = Partial<Pick<ClientStore, 'transferToConfirm'>>
interface State {
  transferToConfirm: Conflict | null | undefined
}

function singleDecision (action: FileAction): TransferDecision {
  if (action === fileActions.skipAll) return fileActions.skip
  if (action === fileActions.renameAll) return fileActions.rename
  if (action === fileActions.mergeOrOverwriteAll) return fileActions.mergeOrOverwrite
  return action
}

export default class ConfirmModalStore extends Component<Props, State> {
  queue: Conflict[] = []
  queuedTransferIds = new Set<DataId>()
  activeTransferId: DataId | null = null
  readonly id = 'transfer-conflict'

  constructor (props: Props) {
    super(props)
    this.state = {
      transferToConfirm: null
    }
    refsStatic.add(this.id, this)
  }

  addConflict = (transfer: Conflict) => {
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
      transferToConfirm: next
    })
  }

  act = (action: FileAction) => {
    const transfer = this.state.transferToConfirm
    if (!transfer) {
      return
    }
    const { id, transferBatch } = transfer
    const policy = singleDecision(action)
    const doFilter = policy !== action && transferBatch

    // For "All" actions, update all existing transfers in the same batch
    if (doFilter) {
      // Update all existing transfers with same batch ID in DOM
      const trid = transferRefId(transfer)
      const prefix = transferBatchPrefix(transferBatch)
      const pendingConflictIds = new Set([
        id,
        ...this.queue
          .filter(d => d.transferBatch === transferBatch)
          .map(d => d.id)
      ])
      for (const [key, r] of refsTransfers.entries()) {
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
    const currentTransfer = getTransferRef(transfer)
    currentTransfer?.onDecision(policy)

    // Move to the next item
    this.activeTransferId = null
    this.setState({
      transferToConfirm: null
    }, this.showNext)
  }

  renderContent (transferToConfirm: Conflict) {
    const {
      fromPath,
      toPath,
      fromFile: {
        isDirectory,
        name,
        modifyTime: modifyTimeFrom,
        rawModifyTime: rawModifyTimeFrom,
        size: sizeFrom,
        type: typeFrom = transferToConfirm.typeFrom
      },
      toFile: {
        modifyTime: modifyTimeTo,
        rawModifyTime: rawModifyTimeTo,
        size: sizeTo,
        type: typeTo = transferToConfirm.typeTo
      }
    } = transferToConfirm
    const action = isDirectory ? e('merge') : e('replace')
    const typeTxt = isDirectory ? e('folder') : e('file')
    const Icon = isDirectory ? FolderOutlined : FileOutlined
    const typeTitle = e(typeTo)
    const otherTypeTitle = e(typeFrom)
    return (
      <div className='confirms-content-wrap'>
        <AnimateText>
          <p className='pd1b color-red font13'>
            {action}
          </p>
          <p className='bold font14'>
            {typeTitle} {typeTxt}: <Icon className='mg1r' />{name}
          </p>
          <p className='font13'>
            {e('size')}: {sizeTo}, {e('modifyTime')}: {formatFileTime(modifyTimeTo, rawModifyTimeTo)}
          </p>
          <p className='pd1b'>
            ({toPath})
          </p>
          <p>
            with
          </p>
          <p className='bold font14'>
            {otherTypeTitle} {typeTxt}: <Icon className='mg1r' />{name}
          </p>
          <p className='font13'>
            {e('size')}: {sizeFrom}, {e('modifyTime')}: {formatFileTime(modifyTimeFrom, rawModifyTimeFrom)}
          </p>
          <p className='pd1b'>
            ({fromPath})
          </p>
        </AnimateText>
      </div>
    )
  }

  renderFooter () {
    const {
      transferToConfirm
    } = this.state
    if (!transferToConfirm) {
      return null
    }
    const {
      fromFile: {
        isDirectory
      }
    } = transferToConfirm
    return (
      <div className='mgq1t pd1y alignright'>
        <Button
          type='dashed'
          className='mg1l'
          onClick={() => this.act(fileActions.skipAll)}
        >
          {e('cancel')}
        </Button>
        <Button
          type='dashed'
          className='mg1l'
          onClick={() => this.act(fileActions.skip)}
        >
          {e('skip')}
        </Button>
        <Button
          danger
          className='mg1l'
          onClick={
            () => this.act(fileActions.mergeOrOverwrite)
          }
        >
          {isDirectory ? e('merge') : e('overwrite')}
        </Button>
        <Button
          type='primary'
          className='mg1l'
          onClick={
            () => this.act(fileActions.rename)
          }
        >
          {e('rename')}
        </Button>
        <div className='pd1t'>
          <Button
            type='dashed'
            danger
            className='mg1l'
            title={
              isDirectory
                ? e('mergeDesc')
                : e('overwriteDesc')
            }
            onClick={
              () => this.act(fileActions.mergeOrOverwriteAll)
            }
          >
            {isDirectory ? e('mergeAll') : e('overwriteAll')}
          </Button>
          <Button
            type='primary'
            className='mg1l'
            title={e('renameDesc')}
            onClick={
              () => this.act(fileActions.renameAll)
            }
          >
            {e('renameAll')}
          </Button>
          <Button
            type='primary'
            className='mg1l'
            title={e('skipAll')}
            onClick={
              () => this.act(fileActions.skipAll)
            }
          >
            {e('skipAll')}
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
      width: 500,
      title: e('fileConflict'),
      footer: this.renderFooter(),
      onCancel: () => this.act(fileActions.cancel)
    }
    return (
      <Modal
        {...modalProps}
      >
        {this.renderContent(transferToConfirm)}
      </Modal>
    )
  }
}
