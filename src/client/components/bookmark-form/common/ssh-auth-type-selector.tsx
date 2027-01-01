import { Radio, Form, type RadioChangeEvent } from 'antd'
import { authTypeMap, type AuthType } from '../../../common/constants/connection'
import { tailFormItemLayout } from '../../../common/form-layout'

export const authTypes = Object.values(authTypeMap)
const RadioButton = Radio.Button
const RadioGroup = Radio.Group
const e = window.translate
const FormItem = Form.Item

interface Props {
  authType?: AuthType
  handleChangeAuthType: (event: RadioChangeEvent) => void
  filterAuthType?: (type: AuthType) => boolean
}

export function selectedAuthType (value: unknown) {
  return authTypes.find(type => type === (value || authTypeMap.password))
}

export function authLabel (type: AuthType) {
  if (type === 'privateKey') return e(type) + '/' + e('certificate')
  return e(type)
}

export default function SshAuthTypeSelector ({ handleChangeAuthType, filterAuthType }: Props) {
  const authTypesFiltered = filterAuthType ? authTypes.filter(filterAuthType) : authTypes
  return (
    <FormItem
      {...tailFormItemLayout}
      className='mg1b'
      name='authType'
    >
      <RadioGroup
        size='small'
        className='bf-pills'
        onChange={handleChangeAuthType}
        buttonStyle='solid'
      >
        {
          authTypesFiltered.map(t => {
            return (
              <RadioButton value={t} key={t}>
                {authLabel(t)}
              </RadioButton>
            )
          })
        }
      </RadioGroup>
    </FormItem>
  )
}
