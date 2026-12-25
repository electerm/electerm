/**
 * Deliver one broadcast keystroke to a target terminal, respecting that
 * terminal's startup-directory input hold.
 *
 * Broadcast input is the same keystroke as typing in the target tab, so it
 * must not run there before a restored `cd` either. The decision lives here
 * (instead of inline in the socket mixin) so it stays testable without the
 * app runtime. Authentication in the target passes through, exactly like the
 * target's own typing.
 *
 * @returns {boolean} true when the key was held instead of sent
 */
export function sendBroadcastToTarget (termRef, data) {
  const addon = termRef.attachAddon
  const queue = termRef.startupQueue
  if (queue?.inputGate?.isActive(addon) && queue.inputGate.capture(
    addon,
    data,
    addon?._passwordPromptDetected ||
      addon?._isAuthPrompt?.() ||
      queue.pausedForPassword === addon
  )) {
    return true
  }
  termRef.socket.send(data)
  return false
}

export default sendBroadcastToTarget
