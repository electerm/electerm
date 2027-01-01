import type { ClientStore } from '../../types/platform'
import type { openFileSelect } from '../common/upload'
import { Button, Dropdown, Space } from 'antd'
import BookmarkTransport from '../tree-list/bookmark-transport'
import download from '../../common/download'
import time from '../../common/time'
import { keywordPresets, mergeKeywordPreset } from '../../common/keyword-presets'

const e = window.translate

type SelectedFile = NonNullable<Awaited<ReturnType<typeof openFileSelect>>>

interface Props {
  store: ClientStore
  resetKeywordForm(): void
}

export default class KeywordsTransport extends BookmarkTransport {
  declare readonly props: Readonly<Props>
  name = 'keywords-highlight'

  beforeUpload = async (file: SelectedFile) => {
    const { store } = this.props
    const txt = file.fileContent !== undefined
      ? file.fileContent
      : await window.fs.readFile?.(file.filePath)
    try {
      if (txt === undefined) throw new Error(e('error'))
      store.setConfig({
        keywords: JSON.parse(txt)
      })
    } catch (e) {
      store.onError(e)
    }
    this.props.resetKeywordForm()
    return false
  }

  handleDownload = () => {
    const { store } = this.props
    const arr = store.config.keywords || []
    const txt = JSON.stringify(arr, null, 2)
    const stamp = time(undefined, 'YYYY-MM-DD-HH-mm-ss')
    download('electerm-' + this.name + '-' + stamp + '.json', txt)
  }

  handleApplyPreset = ({ key }: { key: string }) => {
    const { store } = this.props
    const preset = keywordPresets.find(p => p.name === key)
    if (!preset) {
      return
    }
    store.setConfig({
      keywords: mergeKeywordPreset(store.config.keywords, preset)
    })
    this.props.resetKeywordForm()
  }

  renderPresets () {
    const items = keywordPresets.map(p => ({
      key: p.name,
      label: <span title={p.description}>{p.name}</span>
    }))
    return (
      <Dropdown
        menu={{ items, onClick: this.handleApplyPreset }}
        trigger={['click']}
        key='presets'
      >
        <Button
          title={e('presets')}
          className='keyword-presets-icon'
        >
          {e('presets')}
        </Button>
      </Dropdown>
    )
  }

  render () {
    return (
      <Space.Compact>
        {this.renderExport()}
        {this.renderImport()}
        {this.renderPresets()}
      </Space.Compact>
    )
  }
}
