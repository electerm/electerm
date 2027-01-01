const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const {
  restoreWindowBounds,
  getWindowsWindowState,
  isBoundsVisibleOnAnyDisplay,
  fitBoundsToWorkArea,
  createDisplayRefitter
} = require('../../../src/app/lib/window-restore')

const minWindowWidth = 590
const minWindowHeight = 400

function distanceFromRange (value, start, size) {
  const end = start + size
  if (value < start) {
    return start - value
  }
  if (value > end) {
    return value - end
  }
  return 0
}

function createScreen (displays, options = {}) {
  const calls = {
    matching: [],
    nearestPoint: [],
    allDisplays: 0,
    primaryDisplay: 0
  }
  // When simulating a stale display, getDisplayNearestPoint returns a
  // display that is no longer in the active displays list returned by
  // getAllDisplays.
  const staleDisplay = options.staleDisplay
  return {
    calls,
    getDisplayMatching (rect) {
      calls.matching.push(rect)
      return displays.reduce((best, display) => {
        const xOverlap = Math.max(0, Math.min(
          rect.x + rect.width,
          display.bounds.x + display.bounds.width
        ) - Math.max(rect.x, display.bounds.x))
        const yOverlap = Math.max(0, Math.min(
          rect.y + rect.height,
          display.bounds.y + display.bounds.height
        ) - Math.max(rect.y, display.bounds.y))
        const overlap = xOverlap * yOverlap
        return !best || overlap > best.overlap
          ? { display, overlap }
          : best
      }, null).display
    },
    getDisplayNearestPoint (point) {
      calls.nearestPoint.push(point)
      if (staleDisplay) {
        return staleDisplay
      }
      return displays.reduce((best, display) => {
        const xDistance = distanceFromRange(
          point.x,
          display.bounds.x,
          display.bounds.width
        )
        const yDistance = distanceFromRange(
          point.y,
          display.bounds.y,
          display.bounds.height
        )
        const distance = Math.hypot(xDistance, yDistance)
        return !best || distance < best.distance
          ? { display, distance }
          : best
      }, null).display
    },
    getAllDisplays () {
      calls.allDisplays++
      return displays
    },
    getPrimaryDisplay () {
      calls.primaryDisplay++
      return displays[0]
    }
  }
}

function display ({
  x,
  y,
  width,
  height,
  workArea = { x, y, width, height },
  scaleFactor = 1
}) {
  return {
    bounds: { x, y, width, height },
    workArea,
    scaleFactor
  }
}

function savedSize ({
  width = 1000,
  height = 700,
  screenWidth,
  screenHeight
}) {
  return {
    innerWidth: width,
    height,
    screenWidth,
    screenHeight
  }
}

function restore ({
  displays,
  windowSizeLastState,
  windowPosLastState,
  isDev = false,
  staleDisplay
}) {
  const screen = createScreen(displays, { staleDisplay })
  const bounds = restoreWindowBounds({
    screen,
    windowSizeLastState,
    windowPosLastState,
    isDev,
    minWindowWidth,
    minWindowHeight
  })
  return { bounds, screen }
}

describe('saving Windows window placement', () => {
  it('keeps a work-area-sized normal window unmaximized', () => {
    const primary = display({ x: 0, y: 0, width: 1920, height: 1040 })
    const state = getWindowsWindowState({
      isMinimized: () => false,
      isFullScreen: () => false,
      isMaximized: () => false,
      getBounds: () => primary.workArea
    }, createScreen([primary]))
    assert.deepEqual(state, {
      normalBounds: primary.workArea,
      isMaximized: false,
      screenWidth: 1920,
      screenHeight: 1040
    })
  })

  it('preserves the last placement while minimized or fullscreen', () => {
    assert.equal(getWindowsWindowState({ isMinimized: () => true }), null)
    assert.equal(getWindowsWindowState({ isMinimized: () => false, isFullScreen: () => true }), null)
  })
})

describe('window bounds restoration', () => {
  it('uses the matching display work area on first launch', () => {
    const primary = display({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      workArea: { x: 0, y: 0, width: 1920, height: 1040 }
    })
    const { bounds, screen } = restore({
      displays: [primary]
    })

    assert.deepEqual(bounds, {
      width: 1920,
      height: 1040,
      x: 0,
      y: 0
    })
    assert.equal(screen.calls.matching.length, 1)
    assert.equal(screen.calls.nearestPoint.length, 0)
  })

  it('restores a window on the second display', () => {
    const displays = [
      display({ x: 0, y: 0, width: 1920, height: 1080 }),
      display({ x: 1920, y: 0, width: 1920, height: 1080 })
    ]
    const { bounds, screen } = restore({
      displays,
      windowSizeLastState: savedSize({
        screenWidth: 1920,
        screenHeight: 1080
      }),
      windowPosLastState: { x: 2100, y: 120 }
    })

    assert.deepEqual(bounds, {
      width: 1000,
      height: 700,
      x: 2100,
      y: 120
    })
    assert.deepEqual(screen.calls.nearestPoint, [{ x: 2100, y: 120 }])
  })

  it('uses the second display resolution when restoring its size', () => {
    const displays = [
      display({ x: 0, y: 0, width: 2560, height: 1440 }),
      display({
        x: 2560,
        y: 240,
        width: 1280,
        height: 1024,
        workArea: { x: 2560, y: 240, width: 1280, height: 984 }
      })
    ]
    const { bounds } = restore({
      displays,
      windowSizeLastState: savedSize({
        width: 1000,
        height: 700,
        screenWidth: 1280,
        screenHeight: 984
      }),
      windowPosLastState: { x: 2700, y: 300 }
    })

    assert.deepEqual(bounds, {
      width: 1000,
      height: 700,
      x: 2700,
      y: 300
    })
  })

  it('uses work area coordinates reported for a differently scaled display', () => {
    const displays = [
      display({
        x: 0,
        y: 0,
        width: 2048,
        height: 1280,
        scaleFactor: 1
      }),
      display({
        x: 2048,
        y: 416,
        width: 1536,
        height: 864,
        scaleFactor: 1.25
      })
    ]
    const { bounds } = restore({
      displays,
      windowSizeLastState: savedSize({
        width: 1494,
        height: 864,
        screenWidth: 1536,
        screenHeight: 864
      }),
      windowPosLastState: { x: 2090, y: 416 }
    })

    assert.deepEqual(bounds, {
      width: 1494,
      height: 864,
      x: 2090,
      y: 416
    })
  })

  it('preserves negative x coordinates for a display left of the primary', () => {
    const displays = [
      display({ x: -1920, y: 0, width: 1920, height: 1080 }),
      display({ x: 0, y: 0, width: 2560, height: 1440 })
    ]
    const { bounds } = restore({
      displays,
      windowSizeLastState: savedSize({
        screenWidth: 1920,
        screenHeight: 1080
      }),
      windowPosLastState: { x: -1600, y: 120 }
    })

    assert.deepEqual(bounds, {
      width: 1000,
      height: 700,
      x: -1600,
      y: 120
    })
  })

  it('preserves negative y coordinates for a display above the primary', () => {
    const displays = [
      display({ x: 0, y: -1080, width: 1920, height: 1080 }),
      display({ x: 0, y: 0, width: 1920, height: 1080 })
    ]
    const { bounds } = restore({
      displays,
      windowSizeLastState: savedSize({
        screenWidth: 1920,
        screenHeight: 1080
      }),
      windowPosLastState: { x: 200, y: -900 }
    })

    assert.deepEqual(bounds, {
      width: 1000,
      height: 700,
      x: 200,
      y: -900
    })
  })

  it('centres the window on the primary display when the saved position is off-screen', () => {
    const primary = display({ x: 0, y: 0, width: 1920, height: 1080 })
    const { bounds } = restore({
      displays: [primary],
      windowSizeLastState: savedSize({
        screenWidth: 1920,
        screenHeight: 1080
      }),
      windowPosLastState: { x: 2500, y: 1400 }
    })

    assert.deepEqual(bounds, {
      width: 1000,
      height: 700,
      x: 460,
      y: 190
    })
  })

  it('does not shrink a nearly full-screen normal window by 200 pixels', () => {
    const primary = display({ x: 0, y: 0, width: 1536, height: 864 })
    const { bounds } = restore({
      displays: [primary],
      windowSizeLastState: savedSize({
        width: 1494,
        height: 864,
        screenWidth: 1536,
        screenHeight: 864
      }),
      windowPosLastState: { x: 20, y: 0 }
    })

    assert.deepEqual(bounds, {
      width: 1494,
      height: 864,
      x: 20,
      y: 0
    })
  })

  it('raises saved sizes below the configured minimums', () => {
    const primary = display({ x: 0, y: 0, width: 1920, height: 1080 })
    const { bounds } = restore({
      displays: [primary],
      windowSizeLastState: savedSize({
        width: 200,
        height: 100,
        screenWidth: 1920,
        screenHeight: 1080
      }),
      windowPosLastState: { x: 50, y: 50 }
    })

    assert.deepEqual(bounds, {
      width: minWindowWidth,
      height: minWindowHeight,
      x: 50,
      y: 50
    })
  })

  it('limits an oversized saved window to the target work area', () => {
    const primary = display({
      x: 100,
      y: 50,
      width: 1600,
      height: 1000,
      workArea: { x: 100, y: 80, width: 1600, height: 920 }
    })
    const { bounds } = restore({
      displays: [primary],
      windowSizeLastState: savedSize({
        width: 2200,
        height: 1400,
        screenWidth: 1600,
        screenHeight: 920
      }),
      windowPosLastState: { x: 100, y: 80 }
    })

    assert.deepEqual(bounds, {
      width: 1600,
      height: 920,
      x: 100,
      y: 80
    })
  })

  it('falls back to the primary display when the nearest display is stale', () => {
    // Simulate a race condition: the saved window position is on the
    // primary display, but getDisplayNearestPoint returns a stale
    // display that has since been disconnected and is far off-screen.
    // The clamped bounds end up off-screen, so the safety net must
    // fall back to the primary display.
    const primary = display({ x: 0, y: 0, width: 1920, height: 1080 })
    const stale = display({
      x: 5000,
      y: 5000,
      width: 1920,
      height: 1080
    })

    const { bounds, screen } = restore({
      displays: [primary],
      staleDisplay: stale,
      windowSizeLastState: savedSize({
        screenWidth: 1920,
        screenHeight: 1080
      }),
      windowPosLastState: { x: 100, y: 100 }
    })

    // The computed bounds would be on the stale (disconnected) display,
    // so the safety check should fall back to the primary display's work area.
    assert.deepEqual(bounds, {
      width: 1000,
      height: 700,
      x: 0,
      y: 0
    })
    assert.equal(screen.calls.allDisplays, 1)
    assert.equal(screen.calls.primaryDisplay, 1)
  })

  it('falls back to the primary display when the work area has shrunk since the display was queried', () => {
    // Simulate a race condition: getDisplayNearestPoint returns a display
    // with a large work area (e.g. before the dock was resized), but
    // getAllDisplays reports the same display with a tiny work area.
    // The clamped bounds are visible in the large work area but not in
    // the shrunk one, so the safety net must kick in.
    const largeWorkArea = display({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      workArea: { x: 0, y: 0, width: 1920, height: 1080 }
    })
    const shrunkWorkArea = display({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      workArea: { x: 0, y: 0, width: 50, height: 50 }
    })

    const customScreen = {
      getDisplayMatching: () => largeWorkArea,
      getDisplayNearestPoint: () => largeWorkArea,
      getAllDisplays: () => [shrunkWorkArea],
      getPrimaryDisplay: () => shrunkWorkArea
    }

    const bounds = restoreWindowBounds({
      screen: customScreen,
      windowSizeLastState: savedSize({
        screenWidth: 1920,
        screenHeight: 1080
      }),
      windowPosLastState: { x: 500, y: 500 },
      isDev: false,
      minWindowWidth,
      minWindowHeight
    })

    // The computed bounds (1000x700) are visible in the large work area
    // but not in the shrunk one (50x50). The safety net falls back to
    // the primary display's (shrunk) work area.
    assert.deepEqual(bounds, {
      width: 50,
      height: 50,
      x: 0,
      y: 0
    })
  })

  it('isBoundsVisibleOnAnyDisplay returns true for a fully visible window', () => {
    const primary = display({ x: 0, y: 0, width: 1920, height: 1080 })
    assert.equal(
      isBoundsVisibleOnAnyDisplay(
        { x: 100, y: 100, width: 800, height: 600 },
        [primary]
      ),
      true
    )
  })

  it('isBoundsVisibleOnAnyDisplay returns false for an off-screen window', () => {
    const primary = display({ x: 0, y: 0, width: 1920, height: 1080 })
    assert.equal(
      isBoundsVisibleOnAnyDisplay(
        { x: 3000, y: 3000, width: 800, height: 600 },
        [primary]
      ),
      false
    )
  })

  it('isBoundsVisibleOnAnyDisplay returns true when visible on the second display', () => {
    const displays = [
      display({ x: 0, y: 0, width: 1920, height: 1080 }),
      display({ x: 1920, y: 0, width: 1920, height: 1080 })
    ]
    assert.equal(
      isBoundsVisibleOnAnyDisplay(
        { x: 2100, y: 100, width: 800, height: 600 },
        displays
      ),
      true
    )
  })
})

// The window is dragged across a per-monitor DPI boundary: Windows keeps its
// size in DIP, so a window that filled a big external display overflows the
// laptop panel it was dropped on. fitBoundsToWorkArea is what refits it.
describe('fitting a window to the display it was dragged onto', () => {
  it('returns null for a window that already fits', () => {
    assert.equal(
      fitBoundsToWorkArea(
        { x: 100, y: 100, width: 1000, height: 700 },
        { x: 0, y: 0, width: 1920, height: 1080 },
        minWindowWidth,
        minWindowHeight
      ),
      null
    )
  })

  it('leaves a window that fits exactly where it is, even hanging off an edge', () => {
    // Windows lets the user park a window partly off-screen on purpose; a
    // window that fits must not be snapped back.
    assert.equal(
      fitBoundsToWorkArea(
        { x: 1700, y: 900, width: 1000, height: 700 },
        { x: 0, y: 0, width: 1920, height: 1080 },
        minWindowWidth,
        minWindowHeight
      ),
      null
    )
  })

  it('shrinks a maximized-on-the-big-monitor window to the smaller work area', () => {
    // 2560x1440 external at 100% -> 1920x1080 laptop at 150% (1280x720 DIP).
    assert.deepEqual(
      fitBoundsToWorkArea(
        { x: 0, y: 0, width: 2560, height: 1440 },
        { x: 0, y: 0, width: 1280, height: 720 },
        minWindowWidth,
        minWindowHeight
      ),
      { x: 0, y: 0, width: 1280, height: 720 }
    )
  })

  it('pulls the shrunk window back inside the work area', () => {
    assert.deepEqual(
      fitBoundsToWorkArea(
        { x: 2000, y: 900, width: 2560, height: 1440 },
        { x: 1280, y: 0, width: 1280, height: 720 },
        minWindowWidth,
        minWindowHeight
      ),
      { x: 1280, y: 0, width: 1280, height: 720 }
    )
  })

  it('shrinks only the axis that overflows', () => {
    assert.deepEqual(
      fitBoundsToWorkArea(
        { x: 40, y: 0, width: 1000, height: 1400 },
        { x: 0, y: 0, width: 1920, height: 1080 },
        minWindowWidth,
        minWindowHeight
      ),
      { x: 40, y: 0, width: 1000, height: 1080 }
    )
  })

  it('handles a display left of the primary, with negative coordinates', () => {
    assert.deepEqual(
      fitBoundsToWorkArea(
        { x: -1000, y: 100, width: 2560, height: 1440 },
        { x: -1280, y: 0, width: 1280, height: 720 },
        minWindowWidth,
        minWindowHeight
      ),
      { x: -1280, y: 0, width: 1280, height: 720 }
    )
  })

  it('keeps a window above the configured minimums', () => {
    assert.deepEqual(
      fitBoundsToWorkArea(
        { x: 0, y: 0, width: 200, height: 100 },
        { x: 0, y: 0, width: 1920, height: 1080 },
        minWindowWidth,
        minWindowHeight
      ),
      { x: 0, y: 0, width: minWindowWidth, height: minWindowHeight }
    )
  })

  it('never exceeds a work area smaller than the configured minimums', () => {
    // A degenerate work area wins over minWidth/minHeight: overflowing the
    // screen is worse than being under the minimum.
    assert.deepEqual(
      fitBoundsToWorkArea(
        { x: 0, y: 0, width: 2000, height: 1500 },
        { x: 0, y: 0, width: 400, height: 300 },
        minWindowWidth,
        minWindowHeight
      ),
      { x: 0, y: 0, width: 400, height: 300 }
    )
  })

  it('does not overshoot a fractional work area', () => {
    // Electron reports fractional DIPs on scaled displays.
    assert.deepEqual(
      fitBoundsToWorkArea(
        { x: 0, y: 0, width: 2560, height: 1440 },
        { x: 0, y: 0, width: 1279.6, height: 719.4 },
        minWindowWidth,
        minWindowHeight
      ),
      { x: 0, y: 0, width: 1279, height: 719 }
    )
  })

  it('is idempotent, so re-running it after setBounds is a no-op', () => {
    const workArea = { x: 1280, y: 0, width: 1280, height: 720 }
    const fitted = fitBoundsToWorkArea(
      { x: 2000, y: 900, width: 2560, height: 1440 },
      workArea,
      minWindowWidth,
      minWindowHeight
    )
    assert.equal(
      fitBoundsToWorkArea(fitted, workArea, minWindowWidth, minWindowHeight),
      null
    )
  })
})

// A 2560x1440 external display next to a 1920x1080 laptop panel running at
// 150%, i.e. only 1280x720 DIP of work area. This is the setup from the bug
// report: drag a window filling the external display onto the laptop and it
// does not fit.
const bigDisplay = display({ x: 0, y: 0, width: 2560, height: 1440 })
const laptopDisplay = display({
  x: 2560,
  y: 0,
  width: 1920,
  height: 1080,
  workArea: { x: 2560, y: 0, width: 1280, height: 720 },
  scaleFactor: 1.5
})

function fakeWindow (bounds, state = {}) {
  const calls = { getBounds: 0, setBounds: [] }
  let current = { ...bounds }
  return {
    calls,
    applied: () => ({ ...current }),
    isDestroyed: () => !!state.destroyed,
    isMinimized: () => !!state.minimized,
    isMaximized: () => !!state.maximized,
    isFullScreen: () => !!state.fullScreen,
    getBounds () {
      calls.getBounds++
      return { ...current }
    },
    setBounds (next) {
      calls.setBounds.push({ ...next })
      // A window that refuses the bounds models the OS declining to apply
      // them (e.g. clamping to minWidth).
      if (!state.refuseSetBounds) {
        current = { ...current, ...next }
      }
    }
  }
}

function refit (bounds, { state, displays = [bigDisplay, laptopDisplay] } = {}) {
  const win = fakeWindow(bounds, state)
  const screen = createScreen(displays)
  const handler = createDisplayRefitter(
    win,
    screen,
    minWindowWidth,
    minWindowHeight
  )
  return { win, screen, handler }
}

describe('refitting a window after it is dragged onto another display', () => {
  it('shrinks a window dropped onto the smaller display', () => {
    // Fills the external display, dropped on the laptop.
    const { win, handler } = refit({ x: 2560, y: 0, width: 2560, height: 1440 })
    handler()

    assert.deepEqual(win.calls.setBounds, [
      { x: 2560, y: 0, width: 1280, height: 720 }
    ])
    assert.deepEqual(win.applied(), {
      x: 2560,
      y: 0,
      width: 1280,
      height: 720
    })
  })

  it('leaves a window that fits alone', () => {
    const { win, handler } = refit({ x: 2700, y: 100, width: 1000, height: 700 })
    handler()

    assert.deepEqual(win.calls.setBounds, [])
    assert.deepEqual(win.applied(), {
      x: 2700,
      y: 100,
      width: 1000,
      height: 700
    })
  })

  it('does nothing for a maximized window, which Windows refits itself', () => {
    const { win, handler } = refit(
      { x: 2560, y: 0, width: 2560, height: 1440 },
      { state: { maximized: true } }
    )
    handler()

    assert.deepEqual(win.calls.setBounds, [])
  })

  it('does nothing for a fullscreen, minimized or destroyed window', () => {
    for (const state of [
      { fullScreen: true },
      { minimized: true },
      { destroyed: true }
    ]) {
      const { win, handler } = refit(
        { x: 2560, y: 0, width: 2560, height: 1440 },
        { state }
      )
      handler()
      assert.deepEqual(win.calls.setBounds, [], JSON.stringify(state))
    }
  })

  it('does not apply the bounds twice when setBounds emits moved again', () => {
    const { win, handler } = refit({ x: 2560, y: 0, width: 2560, height: 1440 })
    handler()
    // The OS emits `moved` again for the setBounds above.
    handler()
    handler()

    assert.equal(win.calls.setBounds.length, 1)
  })

  it('gives up if the OS refuses to apply the bounds', () => {
    // Without the last-request guard this would loop: every `moved` would
    // re-request the same bounds the OS keeps rejecting.
    const { win, handler } = refit(
      { x: 2560, y: 0, width: 2560, height: 1440 },
      { state: { refuseSetBounds: true } }
    )
    handler()
    handler()
    handler()

    assert.equal(win.calls.setBounds.length, 1)
  })

  it('refits again when the window lands on a third, even smaller display', () => {
    const tiny = display({
      x: 3840,
      y: 0,
      width: 1024,
      height: 768,
      workArea: { x: 3840, y: 0, width: 1024, height: 728 }
    })
    const { win, handler } = refit(
      { x: 3840, y: 0, width: 2560, height: 1440 },
      { displays: [bigDisplay, laptopDisplay, tiny] }
    )
    handler()

    assert.deepEqual(win.calls.setBounds, [
      { x: 3840, y: 0, width: 1024, height: 728 }
    ])
  })

  it('leaves a small window on the big display alone', () => {
    const { win, handler } = refit({ x: 100, y: 100, width: 1280, height: 720 })
    handler()

    assert.deepEqual(win.calls.setBounds, [])
  })
})

it('restores a detached window on Linux without a drag and flushes each final move on quit', async t => {
  const { EventEmitter } = require('node:events')
  const Module = require('node:module')
  const primary = display({ x: 0, y: 0, width: 1920, height: 1080 })
  const screen = createScreen([primary])
  const noop = () => {}
  let id = 0
  const startup = []
  const { promise: ready, resolve: listening } = Promise.withResolvers()
  class BrowserWindow extends EventEmitter {
    constructor ({ x, y, width, height }) {
      super()
      this.id = ++id
      startup.push('window')
      // Simulate the native window manager adjusting a drop near its top bar.
      this.normal = { x, y: Math.max(24, y), width, height }
      this.webContents = Object.assign(new EventEmitter(), {
        session: { setSpellCheckerDictionaryDownloadURL: noop }
      })
    }

    getNormalBounds () { return { ...this.normal } }
    getBounds () { return this.maximized || this.fullscreen ? primary.bounds : this.getNormalBounds() }
    isDestroyed () { return false }
    isMaximized () { return !!this.maximized }
    isMinimized () { return false }
    isFullScreen () { return !!this.fullscreen }
    loadURL () { startup.push('navigate') }
    close () {
      this.emit('close')
      this.emit('closed')
    }
  }

  const size = savedSize({ screenWidth: 1920, screenHeight: 1080 })
  const states = new Map([['windowSize:1', size], ['windowPos:1', { x: 200, y: 320 }]])
  const mocks = {
    electron: { BrowserWindow, screen },
    '../common/runtime-constants': { isWin: false, isDev: false, packInfo: {}, minWindowWidth, minWindowHeight },
    '../common/default-setting': {},
    '../common/log': { error: noop },
    './last-state': { get: key => states.get(key), set: async (key, value) => states.set(key, value) },
    './on-close': { onClose: noop },
    './ipc': {
      initIpc: () => startup.push('ipc'),
      initAppServer: () => {
        startup.push('start')
        return { ready }
      }
    },
    './key-bind': {},
    './get-port': () => 5570,
    './webview-handler': { init: noop },
    './nav-guard': { installNavGuard: () => startup.push('guard') },
    './title-bar': { getTitleBarOptions: noop },
    './startup-theme': { getStartupTheme: () => ({}) }
  }
  const load = Module._load
  t.mock.method(Module, '_load', function (name, ...args) {
    return mocks[name] || load.call(this, name, ...args)
  })
  const { createWindow } = require('../../app/lib/create-window')
  const { getWindowSize, rememberOpenWindows } = require('../../app/lib/window-control')
  const bounds = { x: 310, y: 110, width: 1000, height: 700 }
  const opening = createWindow({}, { bounds })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(startup, ['start', 'window'])
  listening()
  const first = await opening
  assert.deepEqual(startup, ['start', 'window', 'ipc', 'guard', 'navigate'])
  const detached = await createWindow({}, { initialTab: { id: 'tab' }, bounds: { ...bounds, x: 530, y: 5 } })
  assert.deepEqual(states.get('windowPos:1'), { x: 530, y: 24 })
  detached.close()
  assert.deepEqual(await getWindowSize(1), { ...bounds, x: 530, y: 24, maximized: false })

  const next = await createWindow({})
  assert.deepEqual(states.get('windowPos:1'), { x: 334, y: 134 })
  first.normal.x = 360
  first.emit('move')
  next.normal.y = 220
  next.emit('move')
  first.fullscreen = true
  // The final native position can settle without another move event.
  next.normal.y = 240
  next.maximized = true
  require('../../app/lib/window-manager').getWindowState(next).restore = true
  rememberOpenWindows()
  assert.deepEqual(states.get('openWindowSlots'), [0, 1])
  first.close()
  next.close()
  // A quit retry after pending writes drain has no live windows left.
  rememberOpenWindows()
  assert.deepEqual(states.get('openWindowSlots'), [0, 1])
  assert.deepEqual(states.get('windowPos'), { x: 360, y: 110 })
  assert.deepEqual(states.get('windowPos:1'), { x: 334, y: 240 })

  const argv = process.argv
  process.argv = [...argv, '--autohide']
  t.after(() => { process.argv = argv })
  const restored = [await createWindow({}, { slot: 0 }), await createWindow({}, { slot: 1 })]
  const manual = await createWindow({})
  for (const win of [...restored, manual]) {
    win.minimize = t.mock.fn()
    win.emit('ready-to-show')
    win.emit('ready-to-show')
    assert.equal(win.minimize.mock.callCount(), win === manual ? 0 : 1)
    win.close()
  }
})
