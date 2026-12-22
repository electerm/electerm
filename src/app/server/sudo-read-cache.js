const lifetime = 5 * 60 * 1000

// One instance per SFTP connection. Never cache directory entries or file data.
// An empty credential means the remote sudo command succeeded without a challenge.
class SudoReadCache {
  #entries = new Map()
  #closed = false
  #client

  constructor (client) {
    this.#client = client
    client.once?.('close', this.close)
  }

  #forget (key) {
    const entry = this.#entries.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.secret.fill(0)
    this.#entries.delete(key)
  }

  close = () => {
    this.#client.removeListener?.('close', this.close)
    this.#closed = true
    for (const key of this.#entries.keys()) this.#forget(key)
  }

  async read (operation, path, password, reuse, run) {
    if (this.#closed || !['list', 'preview'].includes(operation)) throw new Error('Invalid sudo read')
    const key = operation + ':' + path
    if (password === undefined) {
      const entry = this.#entries.get(key)
      if (!entry || reuse !== true) return { denied: true }
      if (entry.expires <= Date.now()) {
        this.#forget(key)
        return { denied: true }
      }
      try {
        // Re-run sudo for fresh data. Hits never extend the original deadline.
        return (await run(entry.secret.toString())).result
      } catch (error) {
        if (this.#entries.get(key) === entry) this.#forget(key)
        if (error.sudoDenied) return { denied: true }
        throw error
      }
    }

    this.#forget(key)
    const { result, challenged } = await run(password)
    if (reuse === true && !this.#closed) {
      this.#forget(key)
      if (this.#entries.size >= 32) this.#forget(this.#entries.keys().next().value)
      const secret = Buffer.from(challenged ? password : '')
      const timer = setTimeout(() => this.#forget(key), lifetime)
      timer.unref()
      this.#entries.set(key, { secret, timer, expires: Date.now() + lifetime })
    }
    return result
  }
}

module.exports = { SudoReadCache }
