import type { WidgetAIConfig } from '../../common/ai-feature'

export function isRecord (value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Both run and call results are arbitrary. The host whitelists the fields of
// an AI offer before sending it to either kind of widget panel.
function isOffer (value: unknown): value is WidgetAIConfig {
  return isRecord(value) && typeof value.baseURLAI === 'string' &&
    Object.values(value).every(field => typeof field === 'string')
}

export function widgetAIConfigFromResult (result: unknown) {
  return isRecord(result) && isOffer(result.aiConfig) ? result.aiConfig : undefined
}

export type WidgetRow = Record<string, unknown> | unknown[]

function records (value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function isRow (row: unknown): row is WidgetRow {
  return isRecord(row) || Array.isArray(row)
}

function tableRows (value: unknown): WidgetRow[] {
  if (!Array.isArray(value)) return []
  // Numeric columns address tuple rows. Preserve row identity for actions
  // and widgetRowKey, and avoid copying well-formed tables.
  return value.every(isRow) ? value : value.filter(isRow)
}

function buttons (value: unknown) {
  return records(value).map(button => ({
    label: String(button.label ?? ''),
    action: typeof button.action === 'string' ? button.action : undefined,
    primary: !!button.primary,
    danger: !!button.danger
  }))
}

function messageType (type: unknown): 'success' | 'warning' | 'error' | 'info' {
  return type === 'success' || type === 'warning' || type === 'error' ? type : 'info'
}

// Ant Design uses arrays as nested paths. Only the React key is scalar.
function columnIndex (key: unknown): string | number | (string | number)[] {
  if (Array.isArray(key) && key.every(part => typeof part === 'string' || typeof part === 'number')) return key
  return typeof key === 'string' || typeof key === 'number' ? key : ''
}

// Narrow the display fields once per action. Keep the original reply for the
// JSON fallback and pass untouched row objects back to the widget.
export function widgetActionResult (raw: Record<string, unknown>) {
  const table = isRecord(raw.table) ? raw.table : null
  return {
    raw,
    message: typeof raw.message === 'string' ? raw.message : '',
    messageType: messageType(raw.messageType),
    buttons: buttons(raw.buttons),
    details: records(raw.details).map(item => ({
      label: String(item.label ?? ''),
      value: item.value,
      copy: !!item.copy,
      secret: !!item.secret
    })),
    table: table && {
      rows: tableRows(table.rows),
      columns: records(table.columns).map(column => {
        const dataIndex = columnIndex(column.key)
        return {
          dataIndex,
          key: Array.isArray(dataIndex) ? JSON.stringify(dataIndex) : String(dataIndex),
          title: String(column.title || (Array.isArray(dataIndex) ? dataIndex.join('.') : dataIndex)),
          copy: !!column.copy,
          secret: !!column.secret
        }
      }),
      rowButtons: buttons(table.rowButtons)
    },
    aiConfig: widgetAIConfigFromResult(raw)
  }
}

function serverDetails (value: unknown) {
  if (!isRecord(value)) return null
  return {
    url: typeof value.url === 'string' ? value.url : undefined,
    path: typeof value.path === 'string' ? value.path : undefined
  }
}

// The host can return a single action result or a newly started instance.
export function widgetRunResult (raw: unknown) {
  if (raw == null) throw new Error('The widget returned no result')
  const result = isRecord(raw) ? raw : {}
  return {
    instanceId: typeof result.instanceId === 'string' ? result.instanceId : undefined,
    success: result.success !== false,
    msg: typeof result.msg === 'string' ? result.msg : undefined,
    error: result.error,
    serverInfo: serverDetails(result.serverInfo)
  }
}
