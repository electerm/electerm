import { Checkbox, Input } from 'antd'
import { CheckOutlined, MinusOutlined } from '@ant-design/icons'
import { mode2permission, permission2mode } from '../../common/mode2permission'

const e = window.translate
const columns = ['read', 'write', 'exec']

export default function PermissionMatrix ({ value, original, owner, group, directory, onChange }) {
  const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
  const valid = /^[0-7]{3}$/.test(value)
  const rows = mode2permission(parseInt(valid ? value : original, 8))
  const symbols = rows.map(({ permission }) => columns.map((key, i) => permission[key] ? 'rwx'[i] : '-').join(''))
  const labels = [e('read'), e('write'), directory ? (zh ? '进入' : 'Traverse') : e('exec')]
  const identities = { owner, group }
  const toggle = (permission, key) => {
    permission[key] = !permission[key]
    onChange(permission2mode(rows))
  }
  return (
    <section className='mode-matrix'>
      <div className='mode-summary'>
        <strong>{e('permission')}</strong>
        <code>{valid ? symbols.join('') : '·········'}</code>
        {onChange
          ? (
            <>
              {value !== original && <span className='mode-before'>{original} →</span>}
              <Input
                aria-label={zh ? '八进制权限' : 'Octal permissions'} value={value} maxLength={3}
                inputMode='numeric' spellCheck={false} status={valid ? undefined : 'error'}
                onChange={event => onChange(event.target.value)}
              />
            </>
            )
          : <b>{value}</b>}
      </div>
      {!valid && <div role='alert'>{zh ? '请输入三位 0–7 的数字，例如 644' : 'Enter three digits from 0 to 7, e.g. 644'}</div>}
      <table aria-label={e('permission')}>
        <thead>
          <tr>
            <th scope='col'>{zh ? '身份' : 'Role'}</th>
            {labels.map((label, i) => <th key={columns[i]} scope='col'>{label} <small>{'rwx'[i]}</small></th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, permission }) => (
            <tr key={name}>
              <th scope='row'>
                {e(name)}
                {identities[name] != null && <span title={String(identities[name])}>{identities[name]}</span>}
              </th>
              {columns.map((key, i) => {
                const enabled = permission[key]
                return (
                  <td key={key} data-permission={name + '-' + key} data-enabled={enabled}>
                    {onChange
                      ? <Checkbox disabled={!valid} aria-label={e(name) + ' ' + labels[i]} checked={enabled} onChange={() => toggle(permission, key)} />
                      : enabled ? <CheckOutlined aria-label={zh ? '允许' : 'Allowed'} /> : <MinusOutlined aria-label={zh ? '未授予' : 'Not granted'} />}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
