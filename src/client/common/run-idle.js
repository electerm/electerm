export default function runIdle (callback, options) {
  if (window.requestIdleCallback) return window.requestIdleCallback(callback, options)
  return window.setTimeout(callback, 0)
}
