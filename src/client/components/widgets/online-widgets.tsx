/**
 * Online widgets tab: the widgets.electerm.org index.
 *
 * Browsing is read-only and best-effort — if the site is down the installed
 * widgets tab still works. Installing is deliberately two steps: this list
 * shows what a widget is and where its code lives, then a confirm dialog spells
 * out that main.js runs with full Node privileges. Only after that does the
 * main process fetch the pinned commit and verify every file.
 *
 * Everything here is laid out by antd (Space/Typography/Alert/Spin) plus the
 * shared utility classes; the row chrome is the `.ow-item` rules in
 * widgets.styl. antd 6 deprecated `List`, so the rows are plain markup.
 */
import type { InstalledWidget } from '../../types/widgets'
import { errorText } from '../../common/error-text'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Input,
  Select,
  Space,
  Spin,
  Tag,
  Typography
} from 'antd'
import Modal from '../common/modal'
import WidgetTrustWarning from './widget-trust-warning'
import message from '../common/message'
import {
  loadWidgetRegistry,
  installRegistryWidget,
  registrySourceUrl
} from '../../common/widget-registry'

const e = window.translate
const { Link, Paragraph, Text } = Typography
const REGISTRY_SITE = 'https://widgets.electerm.org'

function formatSize (size: number) {
  if (!size || size < 1024) {
    return `${size} B`
  }
  return `${(size / 1024).toFixed(size < 1024 * 1024 ? 0 : 1)} KB`
}

function labelOptions (labels: readonly string[]) {
  return labels.map(value => ({ value, label: value })).sort((a, b) => a.label.localeCompare(b.label))
}

type Registry = Awaited<ReturnType<typeof loadWidgetRegistry>>
type WidgetRecord = Registry['widgets'][number]
type Catalog = Pick<Registry, 'widgets' | 'revocations'> & {
  categories: ReturnType<typeof labelOptions>
  tags: ReturnType<typeof labelOptions>
}

interface Props {
  installed: readonly InstalledWidget[]
  onInstalled(result: { id: string }): Promise<void>
}

export default function OnlineWidgets ({ installed, onInstalled }: Props) {
  const [registry, setRegistry] = useState<Catalog>({ widgets: [], revocations: [], categories: [], tags: [] })
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState<string>()
  const [tags, setTags] = useState<string[]>([])
  const filtersRef = useRef<globalThis.HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await loadWidgetRegistry()
      setRegistry({
        ...res,
        categories: labelOptions(res.categories),
        tags: labelOptions(res.tags)
      })
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const install = async (record: WidgetRecord, overwrite = false) => {
    setBusyId(record.id)
    try {
      const result = await installRegistryWidget(record.id, overwrite)
      if (result && result.needOverwrite) {
        Modal.confirm({
          title: 'Replace installed widget?',
          content: `"${record.name}" is already installed. Replace it with ${result.source || 'the registry version'}?`,
          okText: e('import'),
          cancelText: e('cancel'),
          onOk: () => install(record, true)
        })
        return
      }
      await onInstalled(result)
    } catch (err) {
      console.error('install registry widget error', err)
      message.error(errorText(err))
    } finally {
      setBusyId('')
    }
  }

  const confirmInstall = (record: WidgetRecord) => {
    Modal.confirm({
      title: `Install ${record.name}?`,
      width: 520,
      okText: e('import'),
      cancelText: e('cancel'),
      content: (
        <div>
          <WidgetTrustWarning className='mg1b' />
          <Space orientation='vertical' size={4} className='width-100'>
            <p className='mg0 wordbreak'>Version: {record.version}</p>
            <p className='mg0 wordbreak'>Author: {record.author || 'unknown'}</p>
            <p className='mg0 wordbreak'>Repository: {record.host}/{record.owner}/{record.repo}</p>
            <p className='mg0 wordbreak'>Commit: {record.ref}</p>
            <p className='mg0 wordbreak'>
              Files: {record.fileCount} ({formatSize(record.totalSize)}), pinned and verified
            </p>
            <Link onClick={() => window.pre.openExternal(registrySourceUrl(record))}>
              View source at this commit
            </Link>
          </Space>
        </div>
      ),
      onOk: () => install(record, false)
    })
  }

  const installedIds = useMemo(() => new Set(
    installed.filter(w => w.builtin === false).map(w => w.id)
  ), [installed])
  const revokedIds = useMemo(() => new Set(registry.revocations.map(r => r.id)), [registry.revocations])
  const query = keyword.trim().toLowerCase()
  const filtered = registry.widgets.filter(record => {
    if (category && !record.categories.includes(category)) return false
    if (!tags.every(tag => record.tags.includes(tag))) return false
    if (!query) return true
    const fields = [record.name, record.description, record.author, record.repo, ...record.categories, ...record.tags]
    return fields.join(' ').toLowerCase().includes(query)
  })

  const renderLabel = (type: 'category' | 'tags', label: string) => {
    const isCategory = type === 'category'
    const filterOnly = () => {
      setKeyword('')
      setCategory(isCategory ? label : undefined)
      setTags(isCategory ? [] : [label])
      filtersRef.current?.scrollIntoView({ block: 'nearest' })
    }
    return (
      <button
        key={`${type}-${label}`}
        type='button'
        title={`${e('filter')} · ${e(type)} · ${label}`}
        onClick={filterOnly}
      >
        <Tag color={isCategory ? 'blue' : undefined}>{label}</Tag>
      </button>
    )
  }

  const renderItem = (record: WidgetRecord) => {
    const isInstalled = installedIds.has(record.id)
    const revoked = revokedIds.has(record.id)
    const busy = busyId === record.id
    return (
      <div key={record.id} className='ow-item'>
        <div className='ow-item-head'>
          <span className='wordbreak'>{record.name}</span>
          <Text type='secondary'>{record.version}</Text>
          {isInstalled ? <Text type='secondary'>{e('installed')}</Text> : null}
        </div>
        <Space orientation='vertical' size={2} className='width-100'>
          <span className='wordbreak'>{record.description}</span>
          {(record.categories.length > 0 || record.tags.length > 0) && (
            <div className='ow-labels'>
              {record.categories.map(label => renderLabel('category', label))}
              {record.tags.map(label => renderLabel('tags', label))}
            </div>
          )}
          <Text type='secondary' className='wordbreak'>
            {record.author || 'unknown'} · {record.host}/{record.owner}/{record.repo} · {record.license || 'no license'}
          </Text>
          <Text type='secondary' className='wordbreak'>
            {record.fileCount} files · {formatSize(record.totalSize)} · {record.ref.slice(0, 7)}
          </Text>
          {revoked
            ? <Text type='danger'>This widget was removed from the registry. Do not reinstall it.</Text>
            : null}
          <Space size={4}>
            <Button
              size='small'
              type='primary'
              disabled={revoked || busy}
              loading={busy}
              onClick={() => confirmInstall(record)}
            >
              {e(isInstalled ? 'update' : 'install')}
            </Button>
            <Button
              type='link'
              size='small'
              onClick={() => window.pre.openExternal(registrySourceUrl(record))}
            >
              {e('source')}
            </Button>
          </Space>
        </Space>
      </div>
    )
  }

  return (
    <div className='item-list'>
      <div className='pd1y ow-filters' ref={filtersRef}>
        <Input.Search
          type='text'
          allowClear
          placeholder={e('search')}
          value={keyword}
          onChange={ev => setKeyword(ev.target.value)}
          className='form-control'
        />
        {registry.categories.length > 0 && (
          <Select
            allowClear
            showSearch
            popupMatchSelectWidth={200}
            aria-label={e('category')}
            placeholder={e('category')}
            value={category}
            options={registry.categories}
            onChange={setCategory}
          />
        )}
        {registry.tags.length > 0 && (
          <Select
            allowClear
            mode='multiple'
            maxTagCount={3}
            popupMatchSelectWidth={200}
            aria-label={e('tags')}
            placeholder={e('tags')}
            value={tags}
            options={registry.tags}
            onChange={setTags}
          />
        )}
      </div>
      {error
        ? <Alert
            type='error'
            showIcon
            title={`Could not load the registry: ${error}`}
            action={<Button type='link' size='small' onClick={load}>{e('retry')}</Button>}
          />
        : null}
      <Paragraph type='secondary'>
        Community widgets are indexed at{' '}
        <Link onClick={() => window.pre.openExternal(REGISTRY_SITE)}>
          widgets.electerm.org
        </Link>. Nothing is installed until you confirm.
      </Paragraph>
      <Spin spinning={loading}>
        {!loading && !error && !filtered.length
          ? <Text type='secondary'>No widgets found.</Text>
          : filtered.map(renderItem)}
      </Spin>
    </div>
  )
}
