import InputAutoFocus from '../../client/components/common/input-auto-focus.tsx'
import InputConfirm from '../../client/components/common/input-confirm.tsx'
import InputNumberConfirm from '../../client/components/common/input-number-confirm.tsx'
import TextareaConfirm from '../../client/components/common/textarea-confirm.tsx'
import SwitchLabel from '../../client/components/common/switch.tsx'
import ItemFilter from '../../client/components/common/item-filter.tsx'
import FontSelect from '../../client/components/common/font-select.tsx'
import { openFileSelect } from '../../client/components/common/upload.tsx'

InputAutoFocus({ type: 'password', selectall: 'yes', ref: input => input?.select() })
InputConfirm({ value: '', onChange: path => path.trim(), addonAfter: 'Reset' })
TextareaConfirm({ rows: 3, value: '', onChange: text => text.split('\n'), getConfirmedValue: () => '' })
InputNumberConfirm({ min: 0, value: 100, onChange: value => value?.toFixed() })
// @ts-expect-error Clearing a number field sends null.
InputNumberConfirm({ value: 1, onChange: (value: number) => value.toFixed() })
// @ts-expect-error The committed text has no event target.
InputConfirm({ value: '', onChange: event => event.target.value })
// @ts-expect-error An editor must read back the same value type it commits.
TextareaConfirm({ value: '', onChange: text => text.trim(), getConfirmedValue: () => 1 })

SwitchLabel({ label: 'Enable', labelPosition: 'before', onChange: checked => !checked })
ItemFilter({ ids: ['cpu'], selected: new Set(['cpu']), onToggle: id => id.trim() })
FontSelect({ value: ['monospace'], onChange: fonts => fonts.join(', ') })

const file = await openFileSelect()
if (file) {
  file satisfies Parameters<typeof window.store.importAll>[0]
  if (file.fileContent === undefined) {
    file.filePath.trim()
  } else {
    file.fileName.trim()
    // @ts-expect-error Browser uploads provide content without a local path.
    file.filePath.trim()
  }
}
