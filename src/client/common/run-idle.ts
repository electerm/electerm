// The setTimeout fallback invokes the callback without a deadline.
export default function runIdle (callback: (deadline?: globalThis.IdleDeadline) => void, options?: globalThis.IdleRequestOptions): number {
  if (window.requestIdleCallback) return window.requestIdleCallback(callback, options)
  return window.setTimeout(callback, 0)
}
