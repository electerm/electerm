const profiles = {
  low: { width: 1280, height: 720, fps: 15, mbps: 2, preference: 'maintain-framerate' },
  balanced: { width: 1920, height: 1080, fps: 30, mbps: 8, preference: 'balanced' },
  high: { width: 3840, height: 2160, fps: 30, mbps: 30, preference: 'maintain-resolution' }
} as const

export type Quality = keyof typeof profiles
export const defaultQuality = 'balanced'
export const qualityOptions = Object.entries(profiles).map(([value, { height, fps }]) => ({
  value,
  label: `≤ ${height === 2160 ? '4K' : height + 'p'} · ${fps} fps`
}))

export function isQuality (value: unknown): value is Quality {
  return typeof value === 'string' && Object.hasOwn(profiles, value)
}

export function captureConstraints (value: Quality = defaultQuality) {
  const { width, height, fps } = profiles[value]
  return { width: { max: width }, height: { max: height }, frameRate: { max: fps } }
}

async function tuneEncoder (sender: globalThis.RTCRtpSender, value: Quality) {
  const { fps, mbps, preference } = profiles[value]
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
export function videoQualityControl (track: globalThis.MediaStreamTrack, sender: globalThis.RTCRtpSender, report: (value: Quality) => void) {
  let current: Quality = defaultQuality
  let pending: Quality | null = null
  let applying = false
  const ended = () => track.readyState === 'ended'
  return async (value: unknown) => {
    if (!isQuality(value)) return
    pending = value
    if (applying) return
    applying = true
    // Coalesce quick changes and keep getParameters/setParameters pairs serial.
    while (pending && !ended()) {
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
      if (ended()) break
      // Older WebRTC implementations can reject optional encoder hints.
      await tuneEncoder(sender, current).catch(() => {})
      if (!pending && !ended()) report(current)
    }
    applying = false
  }
}
