import { Button } from 'antd'
import { notification } from '../common/notification'

export function saveLanguage (language) {
  window.store.setConfig({ language })
  const e = window.translate
  notification.info({
    message: (
      <div>
        {e('saveLang')}
        <Button
          onClick={() => window.location.reload()}
          className='mg1l'
          size='small'
        >
          {e('restartNow')}
        </Button>
      </div>
    )
  })
}
