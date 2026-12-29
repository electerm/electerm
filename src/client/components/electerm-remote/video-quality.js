const profiles = new Map([
  ['low', { width: 1280, height: 720, fps: 15, mbps: 2, preference: 'maintain-framerate' }],
  ['balanced', { width: 1920, height: 1080, fps: 30, mbps: 8, preference: 'balanced' }],
  ['high', { width: 3840, height: 2160, fps: 30, mbps: 30, preference: 'maintain-resolution' }]
])

export const defaultQuality = 'balanced'
export const qualityOptions = Array.from(profiles, ([value, { height, fps }]) => ({
  value,
  label: `≤ ${height === 2160 ? '4K' : height + 'p'} · ${fps} fps`
}))

export function isQuality (value) {
  return profiles.has(value)
}

export function captureConstraints (value = defaultQuality) {
  const { width, height, fps } = profiles.get(value)
  return { width: { max: width }, height: { max: height }, frameRate: { max: fps } }
}

async function tuneEncoder (sender, value) {
  const { fps, mbps, preference } = profiles.get(value)
  const parameters = sender.getParameters()
  parameters.degradationPreference = preference
  for (const encoding of parameters.encodings) {
    encoding.maxBitrate = mbps * 1000000
    encoding.maxFramerate = fps
  }
  await sender.setParameters(parameters)
}

// Reconfigure the existing capture. A second display request would need a new
// permission grant. Only accept named presets, never peer-supplied constraints.
export function videoQualityControl (track, sender, report) {
  let current = defaultQuality
  let pending
  let applying = false
  return async value => {
    if (!isQuality(value)) return
    pending = value
    if (applying) return
    applying = true
    // Coalesce quick changes and keep getParameters/setParameters pairs serial.
    while (pending && track.readyState !== 'ended') {
      const requested = pending
      pending = null
      if (requested !== current) {
        try {
          await track.applyConstraints(captureConstraints(requested))
          current = requested
        } catch {
          // Keep the working capture and report its previous setting.
        }
      }
      if (track.readyState === 'ended') break
      // Older WebRTC implementations can reject optional encoder hints.
      await tuneEncoder(sender, current).catch(() => {})
      if (!pending && track.readyState !== 'ended') report(current)
    }
    applying = false
  }
}
