import { createTitleTag } from '../../common/create-title'
import { DesktopOutlined } from '@ant-design/icons'
import './password-option.styl'

export default function PasswordOption ({ item }) {
  const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
  return (
    <span className='password-option'>
      {createTitleTag(item) || <DesktopOutlined />}
      <span className='password-identity'>
        <strong>{item.title || item.hint || window.translate('bookmark')}</strong>
        {item.title && item.hint && <span>{item.hint}</span>}
        {item.disabled && <span>{zh ? '没有唯一匹配的已存密码' : 'No unique saved password'}</span>}
        {item.remembered && <span>{zh ? '已记住的 sudo 密码' : 'Remembered sudo password'}</span>}
      </span>
      {item.current && <span className='password-current'>{zh ? '当前连接' : 'Current'}</span>}
    </span>
  )
}
