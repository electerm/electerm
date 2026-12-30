const { createRemoteInput } = require('./remote-input')

function watchSession (monitor, stop, { hosting = false } = {}) {
  monitor.on('suspend', stop)
  // A host that started sharing while unlocked stays available. The OS
  // controls capture and input on the lock screen.
  if (hosting) return () => monitor.removeListener('suspend', stop)
  monitor.on('lock-screen', stop)
  // Electron only emits lock-screen on Windows and macOS. Chromium can
  // also report a locked Linux desktop through its idle-state API.
  const timer = process.platform === 'linux' && setInterval(() => {
    if (monitor.getSystemIdleState(1) === 'locked') stop()
  }, 500)
  return () => {
    if (timer) clearInterval(timer)
    monitor.removeListener('suspend', stop)
    monitor.removeListener('lock-screen', stop)
  }
}

// A missing native binary must not prevent startup or viewing another desktop.
function hostInput () {
  if (process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !process.env.DISPLAY)) {
    throw new Error('Electerm Remote hosting requires an X11 session on Linux.')
  }
  if (process.platform === 'darwin' && !require('electron').systemPreferences.isTrustedAccessibilityClient(false)) {
    throw new Error('Allow Electerm in System Settings → Privacy & Security → Accessibility to share mouse and keyboard control.')
  }
  try {
    const robot = require('robotjs')
    // RobotJS tries :0.0 before DISPLAY, which can control a different desktop.
    if (process.platform === 'linux' && robot.getXDisplayName() !== process.env.DISPLAY) {
      robot.setXDisplayName(process.env.DISPLAY)
    }
    return robot
  } catch (cause) {
    throw new Error('Cannot share this desktop because RobotJS could not load. You can still connect to another computer.', { cause })
  }
}

function prepareControl (owner, robot, stop, { desktopCapturer, screen } = require('electron')) {
  const { id, bounds, scaleFactor } = screen.getPrimaryDisplay()
  const input = createRemoteInput(robot, { ...bounds, scaleFactor })
  const session = owner.session
  let active = true
  let requested = false
  // Electron shares this handler across the whole session, including webviews.
  // Grant a single request from the hosting frame after password authentication.
  session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!active || requested || request.audioRequested ||
      !request.videoRequested || owner.isDestroyed() || request.frame !== owner.mainFrame) {
      return callback(null)
    }
    requested = true
    let source
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      source = sources.find(s => s.display_id === String(id))
      if (!source && sources.length === 1 && screen.getAllDisplays().length === 1) source = sources[0]
    } catch {}
    callback(active && source ? { video: source } : null)
  })
  const metrics = (event, display, changed) => {
    // RobotJS maps Windows pointer coordinates across all displays.
    if (changed.some(key => key !== 'workArea')) stop()
  }
  screen.on('display-metrics-changed', metrics)
  screen.on('display-added', stop)
  screen.on('display-removed', stop)
  return {
    handle: input.handle,
    release () {
      active = false
      input.release()
      session.setDisplayMediaRequestHandler(null)
      screen.removeListener('display-metrics-changed', metrics)
      screen.removeListener('display-added', stop)
      screen.removeListener('display-removed', stop)
    }
  }
}

module.exports = { hostInput, prepareControl, watchSession }
