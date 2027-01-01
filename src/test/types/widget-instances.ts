import { createElement } from 'react'
import { widgetRowKey } from '../../client/components/widgets/row-key'
import WidgetAIConfig from '../../client/components/widgets/widget-ai-config'
import WidgetBookmarks, { getBookmarkOffer } from '../../client/components/widgets/widget-bookmarks'
import WidgetInstanceDetail from '../../client/components/widgets/widget-instance-detail'
import WidgetInstances from '../../client/components/widgets/widget-instances'
import openWidgetTab from '../../client/components/widgets/widget-open-tab'
import type { HostWidgetInstance } from '../../client/types/widgets'

const { store } = window
const { widgetInstances } = store
const [instance] = widgetInstances
createElement(WidgetInstances, { widgetInstances, activeItemId: instance.id, onClickItem: store.selectWidgetInstance })
createElement(WidgetInstanceDetail, { instance, store })
declare const host: HostWidgetInstance
// @ts-expect-error The detail view requires an instance with its renderer ID and title.
createElement(WidgetInstanceDetail, { instance: host, store })
createElement(WidgetAIConfig, { aiConfig: host.aiConfig, store })
// @ts-expect-error Widget offers require a base URL.
createElement(WidgetAIConfig, { aiConfig: { modelAI: 'example' }, store })

declare const payload: unknown
const offer = getBookmarkOffer(payload)
createElement(WidgetBookmarks, { offer })
// @ts-expect-error Bookmark defaults do not validate arbitrary widget fields.
offer?.bookmarks[0].host.trim()
widgetRowKey(payload) satisfies string
openWidgetTab(instance.widgetId, payload).id satisfies string
// @ts-expect-error The tab source requires a widget ID.
openWidgetTab(instance, payload)
