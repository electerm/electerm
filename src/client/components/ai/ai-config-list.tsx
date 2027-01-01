import { CheckCircleFilled, CheckCircleOutlined, CopyOutlined, PlusOutlined } from '@ant-design/icons'
import classnames from 'classnames'
import type { MouseEvent } from 'react'
import type { Identified } from '../../common/bookmark-types'
import { getAIConfigName } from '../../common/ai-feature'
import highlight from '../common/highlight'
import ListItemActions from '../common/list-item-actions'
import List from '../setting-panel/list'

const e = window.translate

type ConfigRow = Parameters<List<'aiConfigs'>['renderItem']>[0]

export default class AIConfigList extends List<'aiConfigs'> {
  duplicateItem = (item: ConfigRow) => {
    const { store, onClickItem } = this.props
    const copy = store.saveAIConfig({
      ...item,
      id: undefined,
      nameAI: `${getAIConfigName(item)} (${e('copy')})`
    })
    onClickItem(copy)
  }

  del = (item: Identified, evt?: MouseEvent) => {
    evt?.stopPropagation()
    const { store, activeItemId, setSelection } = this.props
    store.deleteAIConfig(item.id)
    if (item.id === activeItemId) setSelection?.(store.newAIConfig())
  }

  filter = (list: readonly ConfigRow[]) => {
    const query = this.state.keyword.trim().toLowerCase()
    return list.filter(item => getAIConfigName(item).toLowerCase().includes(query))
  }

  renderItem = (item: ConfigRow) => {
    const { appliedId, activeItemId, onClickItem, onApply } = this.props
    const { id } = item
    const applied = !!id && id === appliedId
    const name = id ? getAIConfigName(item) : e('new')
    return (
      <div key={id || 'new'} className={classnames('item-list-unit', { active: id === activeItemId, current: applied })}>
        <button type='button' className='elli pd1y pd2x list-item-title' aria-current={applied || undefined} title={name} onClick={() => onClickItem(item)}>
          {!id && <PlusOutlined aria-hidden className='mg1r' />}
          {applied && <CheckCircleFilled aria-hidden className='mg1r' />}
          {highlight(name, this.state.keyword)}
        </button>
        <ListItemActions>
          {id && !applied && (
            <button type='button' title={e('apply')} onClick={() => onApply?.(id)}>
              <CheckCircleOutlined aria-hidden />
            </button>
          )}
          {id && (
            <button type='button' title={e('duplicate')} onClick={() => this.duplicateItem(item)}>
              <CopyOutlined aria-hidden />
            </button>
          )}
          {this.renderDelBtn(item)}
        </ListItemActions>
      </div>
    )
  }
}
