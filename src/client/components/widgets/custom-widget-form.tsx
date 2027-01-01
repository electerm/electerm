/**
 * Config-mode user widget panel.
 *
 * A user widget without `electerm.ui` does not ship its own HTML. The host
 * renders the form from its `electerm.configs`, calls `electerm.action`
 * (default "run") in the main process with the form values, and draws whatever
 * the action returns:
 *
 *   {
 *     message?: string,
 *     messageType?: 'info' | 'success' | 'warning' | 'error',
 *     details?: [{ label, value, copy?, secret? }],
 *     table?: {
 *       columns: [{ key, title, copy?, secret? }],
 *       rows: [object],
 *       rowButtons?: [{ label, action, danger? }]
 *     },
 *     buttons?: [{ label, action, danger? }],
 *     openTab?: object,           // opened as a new terminal tab
 *     bookmarks?: { bookmarks, bookmarkGroups }  // offered for import; a bare
 *                                                 // bookmark array works too
 *   }
 *
 * Row buttons call the action with `(row, values)`, other buttons and the
 * submit call it with `(values)`. A row action's result is stacked on top of
 * the current one so there is always a way back.
 *
 * An offer (`aiConfig`, `bookmarks`) is drawn right below the message: a long
 * details list or a table must not push it out of sight, since it is the part
 * of the result that asks the user to do something.
 */
import { useMemo, useState } from 'react'
import {
  Alert,
  Button,
  Form,
  Space,
  Table,
  type TableColumnType,
  Tooltip
} from 'antd'
import {
  ArrowLeftOutlined,
  CopyOutlined,
  EyeInvisibleOutlined,
  EyeOutlined
} from '@ant-design/icons'
import {
  rememberedValues,
  rememberValues
} from '../../common/widget-form-memory'
import { copy } from '../../common/clipboard'
import { errorText } from '../../common/error-text'
import type { InstalledWidget, WidgetConfig } from '../../types/widgets'
import message from '../common/message'
import openWidgetTab from './widget-open-tab'
import WidgetAIConfig from './widget-ai-config'
import WidgetBookmarks, { getBookmarkOffer } from './widget-bookmarks'
import { widgetRowKey } from './row-key'
import { widgetActionResult, type WidgetRow } from './widget-result'
import {
  renderConfigItem,
  configInitialValues
} from './config-fields'

const e = window.translate

type ActionResult = ReturnType<typeof widgetActionResult>
type ActionName = string | undefined
interface ActionProps {
  busy: boolean
  onAction: (action: ActionName, row?: WidgetRow) => void
}
interface ResultProps extends ActionProps {
  result: ActionResult | null
  onBack: () => void
  canBack: boolean
}

// The form starts from the values the user last ran this widget with, so a
// second visit does not have to be typed in again. `persist: false` in the
// manifest turns that off (see common/widget-form-memory.ts).
function initialValues (id: string, info: InstalledWidget['info']) {
  return {
    ...configInitialValues(info.configs),
    ...(info.persist === false ? {} : rememberedValues(id, info.configs))
  }
}

function SecretValue ({ value, revealed, onToggle }: { value: unknown, revealed: boolean, onToggle: () => void }) {
  const text = value == null ? '' : String(value)
  return (
    <span className='cwf-secret'>
      <span className='cwf-secret-text elli'>
        {revealed ? text : '•'.repeat(Math.min(text.length || 8, 12))}
      </span>
      <Button
        size='small'
        type='text'
        icon={revealed ? <EyeInvisibleOutlined /> : <EyeOutlined />}
        onClick={onToggle}
      />
      <Button
        size='small'
        type='text'
        icon={<CopyOutlined />}
        onClick={() => {
          copy(text)
          message.success(e('copied'))
        }}
      />
    </span>
  )
}

function ResultButtons ({ buttons, busy, onAction }: ActionProps & { buttons: ActionResult['buttons'] }) {
  if (!buttons.length) {
    return null
  }
  return (
    <Space wrap className='cwf-buttons'>
      {buttons.map((button, i) => (
        <Button
          key={i}
          size='small'
          danger={button.danger}
          type={button.primary ? 'primary' : 'default'}
          disabled={busy}
          onClick={() => onAction(button.action)}
        >
          {button.label}
        </Button>
      ))}
    </Space>
  )
}

function ResultView ({ result, busy, onAction, onBack, canBack }: ResultProps) {
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  // normalized once per result: fixBookmarkData copies every bookmark, and the
  // panel re-renders on every reveal toggle
  const bookmarkOffer = useMemo(
    () => (result ? getBookmarkOffer(result.raw.bookmarks, result.raw.bookmarkGroups) : null),
    [result]
  )
  if (!result) {
    return null
  }
  const {
    message: msg,
    messageType,
    details,
    table,
    buttons,
    aiConfig
  } = result
  const known = msg || details.length || table || buttons.length || aiConfig || bookmarkOffer
  const toggle = (key: string) => setRevealed(old => ({ ...old, [key]: !old[key] }))

  return (
    <div className='cwf-result'>
      {canBack && (
        <div className='cwf-result-head'>
          <Tooltip title={e('close')}>
            <Button
              size='small'
              type='text'
              icon={<ArrowLeftOutlined />}
              onClick={onBack}
            />
          </Tooltip>
        </div>
      )}
      {msg && (
        <Alert
          type={messageType}
          showIcon
          title={msg}
          className='mg1b'
        />
      )}
      <WidgetBookmarks offer={bookmarkOffer} />
      {details.length > 0 && (
        <div className='cwf-details'>
          {details.map((item, i) => (
            <div className='cwf-detail' key={i}>
              <span className='cwf-detail-label'>{item.label}</span>
              <span className='cwf-detail-value'>
                {item.secret
                  ? (
                    <SecretValue
                      value={item.value}
                      revealed={!!revealed['d' + i]}
                      onToggle={() => toggle('d' + i)}
                    />
                    )
                  : (
                    <>
                      <span className='elli' title={String(item.value == null ? '' : item.value)}>
                        {String(item.value == null ? '' : item.value)}
                      </span>
                      {item.copy && (
                        <Button
                          size='small'
                          type='text'
                          icon={<CopyOutlined />}
                          onClick={() => {
                            copy(String(item.value == null ? '' : item.value))
                            message.success(e('copied'))
                          }}
                        />
                      )}
                    </>
                    )}
              </span>
            </div>
          ))}
        </div>
      )}
      {table && (
        <Table<WidgetRow>
          className='cwf-table'
          size='small'
          rowKey={widgetRowKey}
          pagination={table.rows.length > 20 ? { pageSize: 20 } : false}
          dataSource={table.rows}
          columns={table.columns.map<TableColumnType<WidgetRow>>((column, ci) => ({
            title: column.title || column.key,
            dataIndex: column.key,
            key: column.key || ci,
            ellipsis: true,
            render: (value: unknown) => {
              if (column.secret) {
                return (
                  <SecretValue
                    value={value}
                    revealed={!!revealed['c' + ci + ':' + String(value)]}
                    onToggle={() => toggle('c' + ci + ':' + String(value))}
                  />
                )
              }
              return (
                <span className='cwf-cell'>
                  <span className='elli' title={String(value == null ? '' : value)}>
                    {String(value == null ? '' : value)}
                  </span>
                  {column.copy && value != null && (
                    <Button
                      size='small'
                      type='text'
                      icon={<CopyOutlined />}
                      onClick={() => {
                        copy(String(value))
                        message.success(e('copied'))
                      }}
                    />
                  )}
                </span>
              )
            }
          })).concat(
            table.rowButtons.length
              ? [{
                  title: '',
                  key: '__actions',
                  render: (_: unknown, row: WidgetRow) => (
                    <Space size={0}>
                      {table.rowButtons.map((button, i) => (
                        <Button
                          key={i}
                          size='small'
                          type='link'
                          danger={button.danger}
                          disabled={busy}
                          onClick={() => onAction(button.action, row)}
                        >
                          {button.label}
                        </Button>
                      ))}
                    </Space>
                  )
                }]
              : []
          )}
        />
      )}
      <ResultButtons buttons={buttons} busy={busy} onAction={onAction} />
      <WidgetAIConfig aiConfig={aiConfig} store={window.store} />
      {!known && (
        <pre className='cwf-json'>
          {JSON.stringify(result.raw, null, 2)}
        </pre>
      )}
    </div>
  )
}

export default function CustomWidgetForm ({ widget }: { widget: InstalledWidget }) {
  const { id, info } = widget
  const [form] = Form.useForm<WidgetConfig>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<ActionResult[]>([])
  const startValues = useMemo(() => initialValues(id, info), [id, info])

  // Every edit is remembered, not just a submit: a value typed and left behind
  // is what the user expects to find when the panel is opened again.
  const remember = (vals: WidgetConfig) => {
    if (info.persist !== false) {
      rememberValues(id, info.configs, vals)
    }
  }

  const values = () => {
    const v = form.getFieldsValue()
    remember(v)
    return v
  }

  const invoke = async (action: ActionName, values: WidgetConfig, row?: WidgetRow) => {
    if (typeof action !== 'string' || !action) {
      setError('This widget does not name an action for that button')
      return
    }
    setBusy(true)
    setError('')
    try {
      const args = row ? [row, values] : [values]
      const raw = await window.pre.runGlobalAsync('callWidgetFunc', id, action, ...args)
      const result: Record<string, unknown> = raw && typeof raw === 'object' ? { ...raw } : { message: String(raw ?? '') }
      if (result.openTab) {
        const tab = result.openTab
        delete result.openTab
        openWidgetTab(id, tab)
        if (!result.message && !result.details && !result.table && !result.buttons) {
          result.message = 'Done'
          result.messageType = 'success'
        }
      }
      const view = widgetActionResult(result)
      setResults(old => row ? [...old, view] : [view])
    } catch (err) {
      console.error(`widget ${id} action ${action} failed`, err)
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const submit = async (formValues: WidgetConfig) => {
    remember(formValues)
    await invoke(info.action || 'run', formValues)
  }

  const back = () => setResults(old => old.slice(0, -1))

  const result = results.length ? results[results.length - 1] : null

  return (
    <div className='widget-form custom-widget-form'>
      <div className='cwp-head'>
        <div className='cwp-title elli' title={info.description || info.name}>
          {info.name}
          <span className='cwp-version'>{info.version}</span>
        </div>
      </div>
      {info.description && <p className='cwf-desc'>{info.description}</p>}
      <Form
        form={form}
        onFinish={submit}
        onValuesChange={(_, allValues) => remember(allValues)}
        initialValues={startValues}
        layout='horizontal'
      >
        {info.configs.map(config => renderConfigItem(config, form))}
        <Form.Item>
          <Button
            type='primary'
            htmlType='submit'
            loading={busy}
          >
            {info.submitLabel || e('submit')}
          </Button>
        </Form.Item>
      </Form>
      {error && (
        <Alert
          type='error'
          showIcon
          title={error}
          className='mg1b'
          closable
          onClose={() => setError('')}
        />
      )}
      <ResultView
        result={result}
        busy={busy}
        canBack={results.length > 1}
        onBack={back}
        onAction={(action, row) => invoke(action, values(), row)}
      />
    </div>
  )
}
