import { Button } from 'antd'
import { notification } from '../common/notification'
import message from '../common/message'

async function saveAndReload () {
  // The debounced config watcher may still be pending when Restart is clicked.
  try {
    if (window.et.flushConfig) await window.et.flushConfig()
    else await window.pre.runGlobalAsync('saveUserConfig', window.store.config)
    window.location.reload()
  } catch (err) {
    message.error(err.message)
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
