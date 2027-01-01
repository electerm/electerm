import type { BookmarkConfig } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { terminalSerialType } from '../../../common/constants/connection.ts'
import { commonBaudRates, commonDataBits, commonStopBits, commonParities } from '../../../common/constants/serial.ts'
import defaultSettings from '../../../common/default-setting.ts'
import { createBaseInitValues, getTerminalBackgroundDefaults } from '../common/init-values.ts'
import { commonFields, lineEndingFields, triggersTab } from './common-fields.ts'
import { serialEncoding, serialEncodingOptions } from '../common/encodes.ts'

const e = window.translate

const serialConfig = {
  key: 'serial',
  type: terminalSerialType,
  initValues: (props) => {
    const values = createBaseInitValues(props, terminalSerialType, {
      baudRate: 9600,
      dataBits: 8,
      lock: true,
      stopBits: 1,
      parity: 'none',
      rtscts: false,
      initialDtr: true,
      initialRts: true,
      xon: false,
      xoff: false,
      xany: false,
      txLineEnding: '\r',
      rxLineEnding: 'none',
      closeSequence: '\\x01ky',
      closeSequenceDelay: 500,
      term: defaultSettings.terminalType,
      displayRaw: false,
      runScripts: [{}],
      ignoreKeyboardInteractive: false,
      ...getTerminalBackgroundDefaults(defaultSettings)
    })
    values.encode = serialEncoding(values.encode)
    return values
  },
  layout: formItemLayout,
  tabs: () => [
    {
      key: 'auth',
      label: e('auth'),
      fields: [
        commonFields.category,
        commonFields.colorTitle,
        { type: 'serialPathSelector', name: 'path', label: 'path', rules: [{ required: true, message: 'path required' }] },
        {
          type: 'autocomplete',
          name: 'baudRate',
          label: 'baudRate',
          options: commonBaudRates.map(d => ({ value: d.toString(), label: d.toString() })),
          normalize: (value) => {
            if (value === '' || value == null) {
              return undefined
            }
            const numValue = Number(value)
            return isNaN(numValue) ? undefined : numValue
          }
        },
        { type: 'select', name: 'dataBits', label: 'dataBits', options: commonDataBits.map(d => ({ value: d, label: d })) },
        { type: 'select', name: 'stopBits', label: 'stopBits', options: commonStopBits.map(d => ({ value: d, label: d })) },
        { type: 'select', name: 'parity', label: 'parity', options: commonParities.map(d => ({ value: d, label: d })) },
        { type: 'switch', name: 'lock', label: 'lock', valuePropName: 'checked' },
        { type: 'switch', name: 'rtscts', label: 'rtscts', valuePropName: 'checked' },
        { type: 'switch', name: 'initialDtr', label: 'DTR on open', valuePropName: 'checked' },
        { type: 'switch', name: 'initialRts', label: 'RTS on open', valuePropName: 'checked' },
        { type: 'switch', name: 'xon', label: 'xon', valuePropName: 'checked' },
        { type: 'switch', name: 'xoff', label: 'xoff', valuePropName: 'checked' },
        { type: 'switch', name: 'xany', label: 'xany', valuePropName: 'checked' },
        { ...commonFields.encode, options: serialEncodingOptions },
        ...lineEndingFields,
        {
          type: 'input',
          name: 'closeSequence',
          label: e('closeSequence'),
          props: { placeholder: '\\x01ky' }
        },
        {
          type: 'number',
          name: 'closeSequenceDelay',
          label: e('closeSequenceDelay'),
          props: { min: 0, max: 10000, step: 100 }
        },
        commonFields.runScripts,
        commonFields.description,
        { type: 'input', name: 'type', label: 'type', hidden: true }
      ]
    },
    {
      key: 'settings',
      label: e('advanced'),
      fields: [
        { type: 'terminalBackground', name: 'terminalBackground', label: () => e('terminalBackgroundImage') }
      ]
    },
    {
      key: 'quickCommands',
      label: e('quickCommands'),
      fields: [
        { type: 'quickCommands', name: '__quick__', label: '' }
      ]
    },
    triggersTab()
  ]
} satisfies BookmarkConfig

export default serialConfig
