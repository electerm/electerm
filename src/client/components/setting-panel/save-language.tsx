import { Button } from 'antd'
import { notification } from '../common/notification'
import message from '../common/message'
import { errorText } from '../../common/error-text.ts'

async function saveAndReload () {
  // The debounced config watcher may still be pending when Restart is clicked.
  try {
    if (window.et.flushConfig) await window.et.flushConfig()
    else await window.pre.runGlobalAsync('saveUserConfig', window.store.config)
    window.location.reload()
  } catch (err) {
    message.error(errorText(err))
  }
}

export function notifyLanguageChange () {
  const e = window.translate
  notification.info({
    message: (
      <div>
        {e('saveLang')}
        <Button
          onClick={saveAndReload}
          className='mg1l'
          size='small'
        >
          {e('restartNow')}
        </Button>
      </div>
    )
  })
}
