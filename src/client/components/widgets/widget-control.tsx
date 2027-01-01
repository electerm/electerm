/**
 * Widget control component - shows form for a selected widget
 */
import type { SettingsTabProps } from '../setting-panel/setting-modal'
import type { InstalledWidget, WidgetConfig } from '../../types/widgets'
import { errorText } from '../../common/error-text'
import { isRecord, widgetRunResult } from './widget-result'
import React, { useState } from 'react'
import { Alert } from 'antd'
import WidgetForm from './widget-form'
import WidgetContact from './widget-contact'
import CustomWidgetPanel from './custom-widget-panel'
import CustomWidgetForm from './custom-widget-form'
import { showMsg } from './widget-notification-with-details'
import { withPersistedApiKeys } from '../../common/widget-api-key'

interface Props {
  formData: SettingsTabProps['settingItem']
  widgetInstancesLength: number
}

// The shared settings editor also passes an empty draft before selection.
function isWidget (item: Props['formData']): item is InstalledWidget {
  return typeof item.id === 'string' && !!item.id && 'info' in item && isRecord(item.info) &&
    'builtin' in item && typeof item.builtin === 'boolean'
}

export default function WidgetControl ({ formData, widgetInstancesLength }: Props) {
  const [loading, setLoading] = useState(false)
  const widget = formData
  if (!isWidget(widget)) {
    return (
      <div className='widget-control-empty aligncenter pd3'>
        <p>{window.translate('selectWidgetToConfigure')}</p>
        <WidgetContact />
      </div>
    )
  }

  // A widget folder that failed to load is listed on purpose: silence here is
  // what makes a broken custom widget impossible to diagnose.
  if (widget.state === 'error') {
    return (
      <div className='widget-control pd2'>
        <Alert
          type='error'
          showIcon
          title={widget.info.name || widget.id}
          description={widget.error}
        />
      </div>
    )
  }

  // A user widget that ships its own UI (electerm.ui in its package.json)
  // renders that instead of the generated config form.
  if (widget.info.ui) {
    return <CustomWidgetPanel widget={widget} />
  }

  // Config mode: no ui, frontend type — electerm draws the form from
  // electerm.configs and shows the action's result in the same panel.
  if (
    widget.builtin === false &&
    widget.info.type === 'frontend'
  ) {
    return <CustomWidgetForm widget={widget} />
  }

  // Check if this widget already has a running instance
  // widgetInstancesLength is used to trigger re-render when instances change
  const hasRunningInstance = widgetInstancesLength > 0 && window.store.widgetInstances.some(
    instance => instance.widgetId === widget.id
  )

  const handleFormSubmit = async (values: WidgetConfig) => {
    // the form does not remember what was typed last time, so a generated
    // secret would be empty on every launch — fill it from storage before the
    // widget sees it, and remember a key the user replaced
    const config = withPersistedApiKeys(
      widget.id,
      widget.info.configs,
      values
    )
    setLoading(true)
    try {
      const raw = await window.store.runWidget(widget.id, config)
      const { instanceId, success, error, msg, serverInfo } = widgetRunResult(raw)
      if (!instanceId) {
        if (success === false) {
          showMsg('Failed to run widget', 'error', null, 10, error ? errorText(error) : '')
        } else {
          showMsg(msg, 'success', null, 10)
        }
        return
      }
      // The instance list belongs to the main process: runWidget refreshed it,
      // so this is the same instance the panel, the sidebar badge and the
      // detail view read (store/widgets.ts refreshWidgetInstances)
      const instance = window.store.widgetInstances.find(
        i => i.id === instanceId
      )
      if (config.autoRun && instance) {
        // set, not toggle: the switch reads "on", and a widget that was already
        // in the auto-run list must not be flipped out of it by pressing Run
        window.store.setWidgetAutoRun(widget.id, true, config)
      }
      showMsg(msg, 'success', serverInfo, 10)
    } catch (err) {
      console.error('Failed to run widget:', err)
      showMsg(`Failed to run widget: ${errorText(err)}`, 'error', null, 10)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className='widget-control'>
      <WidgetForm
        widget={widget}
        onSubmit={handleFormSubmit}
        loading={loading}
        hasRunningInstance={hasRunningInstance}
      />
    </div>
  )
}
