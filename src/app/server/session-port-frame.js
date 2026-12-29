// An endpoint can fail before its close event reaches the worker. The caller
// decides whether to retain the shell or close this protocol stream.
function postPortFrame (port, frame) {
  try {
    port.postMessage(frame)
    return true
  } catch {
    return false
  }
}

function portData (chunk, copy = false) {
  if (ArrayBuffer.isView(chunk)) {
    // A pooled Buffer can share its backing store with unrelated data.
    const { buffer, byteOffset, byteLength } = chunk
    if (!copy && byteLength === buffer.byteLength) return buffer
    return buffer.slice(byteOffset, byteOffset + byteLength)
  }
  if (copy && chunk instanceof ArrayBuffer) return chunk.slice(0)
  return chunk
}

module.exports = { postPortFrame, portData }
