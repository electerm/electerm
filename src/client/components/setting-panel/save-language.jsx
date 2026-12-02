import { Button } from 'antd'
import { notification } from '../common/notification'

export function notifyLanguageChange () {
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
