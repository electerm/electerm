import {
  BookOutlined,
  FolderOutlined,
  ImportOutlined,
  ExportOutlined,
  CodeOutlined,
  MenuOutlined,
  EditOutlined
} from '@ant-design/icons'
import { Button, Space, Dropdown, Flex } from 'antd'
import copy from 'json-deep-copy'
import time from '../../common/time'
import download from '../../common/download'
import Upload, { openFileSelect } from '../common/upload'
import { beforeBookmarkUpload, bookmarkUpload } from './bookmark-upload'
import type { StoreState } from '../../store/init-state'

const e = window.translate

interface Props extends Pick<StoreState, 'bookmarks' | 'bookmarkGroups'> {
  onNewBookmark: () => void
  onNewBookmarkGroup: () => void
  onExport: () => void
  onSshConfigs: () => void
}

export default function BookmarkToolbar (props: Props) {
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
      key: 'new-bookmark',
      label: titleNew,
      onClick: onNewBookmark,
      icon: <BookOutlined />
    },
    {
      key: 'new-group',
      label: titleEdit,
      onClick: onNewBookmarkGroup,
      icon: <FolderOutlined />
    },
    {
      key: 'edit',
      label: e('edit'),
      onClick: handleToggleEdit,
      icon: <EditOutlined />
    },
    {
      key: 'import',
      label: e('import'),
      onClick: () => {
        document.querySelector<globalThis.HTMLElement>('.upload-bookmark-icon')?.click()
      },
      icon: <ImportOutlined />
    },
    {
      key: 'overwrite',
      label: 'Import and replace bookmarks with matching IDs',
      onClick: async () => {
        const file = await openFileSelect()
        if (file) await bookmarkUpload(file, { overwrite: true })
      },
      icon: <ImportOutlined />
    },
    {
      key: 'export',
      label: e('export'),
      onClick: onExport,
      icon: <ExportOutlined />
    },
    {
      key: 'ssh-configs',
      label: e('loadSshConfigs'),
      onClick: onSshConfigs,
      icon: <CodeOutlined />
    }
  ]

  const ddProps = {
    menu: {
      items
    }
  }

  return (

    <div className='pd1b pd1r'>
      <Flex justify='space-between' align='center'>
        <div>
          <Space.Compact>
            <Button onClick={onNewBookmark} title={titleNew}>
              <BookOutlined className='with-plus' />
            </Button>
            <Button onClick={onNewBookmarkGroup}>
              <FolderOutlined className='with-plus' />
            </Button>
            <Button
              icon={<EditOutlined />}
              onClick={handleToggleEdit}
              title={e('edit')}
            />
            <Button
              icon={<ExportOutlined />}
              onClick={handleDownload}
              title={e('export')}
              className='download-bookmark-icon'
            />
            <Upload
              beforeUpload={beforeUpload}
              fileList={[]}
              className='upload-bookmark-icon'
            >
              <Button
                icon={<ImportOutlined />}
                title={e('importFromFile')}
              />
            </Upload>
            <Button onClick={onSshConfigs}>
              <CodeOutlined />
            </Button>
          </Space.Compact>
        </div>
        <div>
          <Dropdown {...ddProps}>
            <MenuOutlined />
          </Dropdown>
        </div>
      </Flex>
    </div>
  )
}
