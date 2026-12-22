import {
  BookOutlined,
  FolderOutlined,
  ImportOutlined,
  ExportOutlined,
  CodeOutlined,
  EllipsisOutlined,
  EditOutlined
} from '@ant-design/icons'
import { Button, Dropdown } from 'antd'
import copy from 'json-deep-copy'
import time from '../../common/time'
import download from '../../common/download'
import Upload, { openFileSelect } from '../common/upload'
import { beforeBookmarkUpload, bookmarkUpload } from './bookmark-upload'

const e = window.translate

export default function BookmarkToolbar (props) {
  const {
    onNewBookmark,
    onNewBookmarkGroup,
    onExport,
    onSshConfigs,
    bookmarkGroups,
    bookmarks
  } = props
  const beforeUpload = beforeBookmarkUpload

  const handleDownload = () => {
    const txt = JSON.stringify({
      bookmarkGroups: copy(bookmarkGroups || []),
      bookmarks: copy(bookmarks || [])
    }, null, 2)
    const stamp = time(undefined, 'YYYY-MM-DD-HH-mm-ss')
    download('bookmarks-' + stamp + '.json', txt)
  }
  const handleToggleEdit = () => {
    window.store.bookmarkSelectMode = true
  }
  const titleNew = e('newBookmark')
  const titleEdit = `${e('new')} ${e('bookmarkCategory')}`
  const items = [
    {
      label: titleNew,
      onClick: onNewBookmark,
      icon: <BookOutlined />
    },
    {
      label: titleEdit,
      onClick: onNewBookmarkGroup,
      icon: <FolderOutlined />
    },
    {
      label: e('edit'),
      onClick: handleToggleEdit,
      icon: <EditOutlined />
    },
    {
      label: e('import'),
      onClick: () => {
        const fileInput = document.querySelector('.upload-bookmark-icon')
        if (fileInput) {
          fileInput.click()
        }
      },
      icon: <ImportOutlined />
    },
    {
      label: 'Import and replace bookmarks with matching IDs',
      onClick: async () => {
        const file = await openFileSelect()
        if (file) await bookmarkUpload(file, { overwrite: true })
      },
      icon: <ImportOutlined />
    },
    {
      label: e('export'),
      onClick: onExport,
      icon: <ExportOutlined />
    },
    {
      label: e('loadSshConfigs'),
      onClick: onSshConfigs,
      icon: <CodeOutlined />
    }
  ]

  return (
    <>
      <Dropdown menu={{ items: items.map((item, i) => ({ ...item, key: String(i) })) }} trigger={['click']}>
        <Button type='text' className='bm-more' title={e('menu')} icon={<EllipsisOutlined />} />
      </Dropdown>
      <div hidden>
        <button className='download-bookmark-icon' onClick={handleDownload} />
        <Upload beforeUpload={beforeUpload} fileList={[]} className='upload-bookmark-icon'>
          <Button icon={<ImportOutlined />} />
        </Upload>
      </div>
    </>
  )
}
