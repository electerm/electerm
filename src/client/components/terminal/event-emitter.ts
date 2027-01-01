type Listener<Args extends unknown[]> = (...args: Args) => void

export default class EventEmitter<Events extends Record<keyof Events, unknown[]> = Record<string, unknown[]>> {
  _events: { [Key in keyof Events]?: Listener<Events[Key]>[] } = Object.create(null)

  on<Key extends keyof Events> (event: Key, listener: Listener<Events[Key]>) {
    if (!this._events[event]) {
      this._events[event] = []
    }
    this._events[event].push(listener)
    return this
  }

  off<Key extends keyof Events> (event: Key, listener: Listener<Events[Key]>) {
    if (!this._events[event]) return this
    this._events[event] = this._events[event].filter(l => l !== listener)
    return this
  }

  emit<Key extends keyof Events> (event: Key, ...args: Events[Key]) {
    if (!this._events[event]) return false
    this._events[event].forEach(listener => {
      listener(...args)
    })
    return true
  }
}
