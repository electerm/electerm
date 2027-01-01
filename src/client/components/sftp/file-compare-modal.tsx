/**
 * file compare modal - shows side by side comparison of two files' attributes
 * and an optional code/content diff tab for text files
 */

import React, { lazy } from 'react'
import { Spin, Tabs } from 'antd'
import Modal from '../common/modal'
import { fileEntryPath } from '../../common/resolve'
import { formatFileTime } from '../../common/time'
import { mode2permission, permission2mode } from '../../common/mode2permission'
import FileIcon from './file-icon'
import { formatFileSize } from './file-size'
import { refsStatic } from '../common/ref'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import type { DirectoryFile } from '../../types/sftp-view'
import type { FileContext } from './file-info-modal'
import type { CompareFiles } from './code-compare'
import './file-compare-modal.styl'

interface State extends Partial<FileContext & CompareFiles> {
  visible: boolean
  activeTab: string
}

const e = window.translate

// lazy load the code compare component so it is only bundled when needed
const CodeCompare = lazy(() => import('./code-compare'))

const Loading = () => (
  <div className='aligncenter pd3'>
    <Spin />
  </div>
)

export default class FileCompareModal extends React.PureComponent<{}, State> {
  state: State = {
    visible: false,
    file1: undefined,
    file2: undefined,
    uidTree: {},
    gidTree: {},
    activeTab: 'info'
  }

  componentDidMount () {
    refsStatic.add('file-compare-modal', this)
  }

  showFileCompareModal (data: FileContext & CompareFiles) {
    this.setState({
      ...data,
      visible: true,
      activeTab: 'info'
    })
  }

  onClose = () => {
    this.setState({
      file1: undefined,
      file2: undefined,
      visible: false,
      activeTab: 'info'
    })
  }

  renderInfo (file1: DirectoryFile, file2: DirectoryFile, tab: FileContext['tab'], uidTree: FileContext['uidTree'], gidTree: FileContext['gidTree']) {
    const {
      host,
      port,
      username
    } = tab
    const fp1 = fileEntryPath(file1)
    const fp2 = fileEntryPath(file2)
    const ffp1 = file1.type === 'local'
      ? fp1
      : `${username}@${host}:${port}:${fp1}`
    const ffp2 = file2.type === 'local'
      ? fp2
      : `${username}@${host}:${port}:${fp2}`

    const permission1 = file1.mode == null ? '—' : permission2mode(mode2permission(file1.mode))
    const permission2 = file2.mode == null ? '—' : permission2mode(mode2permission(file2.mode))

    const rows = [
      [
        e('name'),
        (
          <React.Fragment key='name1'>
            <FileIcon file={file1} height={20} />
            {' '}
            {file1.isSymbolicLink ? <sup className='color-blue symbolic-link-icon'>*</sup> : null}
            {file1.name}
          </React.Fragment>
        ),
        (
          <React.Fragment key='name2'>
            <FileIcon file={file2} height={20} />
            {' '}
            {file2.isSymbolicLink ? <sup className='color-blue symbolic-link-icon'>*</sup> : null}
            {file2.name}
          </React.Fragment>
        )
      ],
      [
        e('type'),
        file1.isDirectory ? e('folder') : e('file'),
        file2.isDirectory ? e('folder') : e('file')
      ],
      [
        e('size'),
        file1.isDirectory ? '-' : formatFileSize(file1.size, window.store.config.sftpFileSizeUnit, true),
        file2.isDirectory ? '-' : formatFileSize(file2.size, window.store.config.sftpFileSizeUnit, true)
      ],
      [e('mode'), permission1, permission2],
      [e('fullPath'), ffp1, ffp2],
      [e('owner'), uidTree['' + file1.owner] || file1.owner, uidTree['' + file2.owner] || file2.owner],
      [e('group'), gidTree['' + file1.group] || file1.group, gidTree['' + file2.group] || file2.group],
      [e('accessTime'), formatFileTime(file1.accessTime), formatFileTime(file2.accessTime)],
      [e('modifyTime'), formatFileTime(file1.modifyTime, file1.rawModifyTime), formatFileTime(file2.modifyTime, file2.rawModifyTime)]
    ]

    return (
      <table className='file-compare-table'>
        <tbody>
          {rows.map(([label, v1, v2], i) => {
            const same = String(v1 ?? '') === String(v2 ?? '')
            const cls = same ? '' : 'file-compare-diff'
            return (
              <tr key={i}>
                <td className='bold file-compare-label'>{label}</td>
                <td className={cls}>{v1}</td>
                <td className={cls}>{v2}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    )
  }

  render () {
    const {
      visible,
      file1,
      file2,
      tab,
      uidTree = {},
      gidTree = {},
      activeTab
    } = this.state
    if (!visible || !file1 || !file2 || !tab) {
      return null
    }
    const title = e('compare')
    const isCodeTab = activeTab === 'code'
    const width = isCodeTab ? '90%' : 800
    const ps = {
      open: visible,
      width,
      title,
      footer: null,
      onCancel: this.onClose
    }

    const tabItems = [
      {
        key: 'info',
        label: e('info'),
        children: this.renderInfo(file1, file2, tab, uidTree, gidTree)
      },
      {
        key: 'code',
        label: e('code'),
        children: (
          <LazyBoundary>
            <PanelSuspense fallback={<Loading />}>
              <CodeCompare file1={file1} file2={file2} tab={tab} />
            </PanelSuspense>
          </LazyBoundary>
        )
      }
    ]

    return (
      <Modal {...ps}>
        <Tabs
          activeKey={activeTab}
          onChange={key => this.setState({ activeTab: key })}
          items={tabItems}
        />
      </Modal>
    )
  }
}
