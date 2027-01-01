import type { BookmarkConfig } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { terminalWebType } from '../../../common/constants.ts'
import { parseWebBookmarkUrl } from '../../../common/web-bookmark-url.ts'
import { createBaseInitValues } from '../common/init-values.ts'
import { commonFields } from './common-fields.ts'

const e = window.translate

const webConfig = {
  key: 'web',
  type: terminalWebType,
  initValues: (props) => {
    return createBaseInitValues(props, terminalWebType)
  },
  layout: formItemLayout,
  tabs: () => [
    {
      key: 'main',
      label: e('auth'),
      fields: [
        commonFields.category,
        commonFields.colorTitle,
        {
          type: 'input',
          name: 'url',
          label: () => e('URL'),
          rules: [
            { required: true, message: e('Please input URL') },
            {
              validator: (_, value: string) =>
                parseWebBookmarkUrl(value)
                  ? Promise.resolve()
                  : Promise.reject(new Error(e('URL must start with http:// or https://')))
            }
          ]
        },
        commonFields.description,
        { type: 'input', name: 'useragent', label: () => e('useragent') },
        { type: 'switch', name: 'hideAddressBar', label: 'hideAddressBar', valuePropName: 'checked' },
        commonFields.type
      ]
    }
  ]
} satisfies BookmarkConfig

export default webConfig
