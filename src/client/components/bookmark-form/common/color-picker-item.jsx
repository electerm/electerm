/**
 * Combined bookmark icon and color control.
 *
 * Rendered as the prefix of the title field (`colorTitle` in the form configs),
 * so every session type gets the same control. `color` and `icon` are
 * registered here because they are not regular form fields: they belong to the
 * bookmark, the user never types them.
 */

import { Form, Input } from 'antd'
import AppearancePicker from '../../common/appearance-picker.jsx'

const FormItem = Form.Item

export function ColorPickerItem ({ dirtyRef }) {
  const form = Form.useFormInstance()
  const color = Form.useWatch('color', form)
  const icon = Form.useWatch('icon', form)

  function update (fields) {
    if (dirtyRef) dirtyRef.current = true
    form.setFieldsValue(fields)
  }

  return (
    <>
      <FormItem name='color' hidden><Input /></FormItem>
      <FormItem name='icon' hidden><Input /></FormItem>
      <AppearancePicker
        color={color}
        icon={icon}
        onColorChange={value => update({ color: value })}
        onIconChange={value => update({ icon: value })}
      />
    </>
  )
}
