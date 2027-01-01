/**
 * Create a quick command from outside the settings panel (e.g. from the
 * command history action menu), reusing the very same form the settings panel
 * uses — no fork of the form, so fields/validation stay in sync.
 *
 * The form is heavy (form, shortcuts editor, templates), and it otherwise only
 * lives inside the lazily loaded quick commands setting tab, so lazy load it
 * here as well.
 */

import { lazy } from 'react'
import {
  Modal,
  Spin
} from 'antd'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import generate from '../../common/uid'
import type { CommandStep } from '../../store/init-state'
import type { ClientStore } from '../../types/platform'

const QuickCommandForm = lazy(() => import('./quick-commands-form'))

const e = window.translate

type Props = {
  store: ClientStore
  name?: string
  labels?: string[]
  isRecorded?: boolean
  onClose: () => void
} & (
  | { command: string, commands?: never }
  | { commands: CommandStep[], command?: never }
)

export default function QuickCommandCreateModal (props: Props) {
  // `commands` (a list of steps, e.g. a recording) or one `command`
  const { store, command, commands, name, labels, isRecorded, onClose } = props
  const formData = {
    id: '',
    name: name || e('newQuickCommand'),
    commands: commands || [{
      command,
      id: generate(),
      delay: 100
    }],
    labels: labels || [],
    isRecorded
  }
  return (
    <Modal
      open
      title={e('addQuickCommands')}
      onCancel={onClose}
      destroyOnHidden
      footer={null}
      width={560}
    >
      <LazyBoundary>
        <PanelSuspense
          fallback={(
            <div className='pd3 aligncenter'>
              <Spin />
            </div>
          )}
        >
          <QuickCommandForm
            store={store}
            formData={formData}
            onSaved={onClose}
            onMissingAIConfig={() => store.toggleAIConfig()}
          />
        </PanelSuspense>
      </LazyBoundary>
    </Modal>
  )
}
