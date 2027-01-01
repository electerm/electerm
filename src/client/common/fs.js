import fetch from './fetch-from-server'
import { createOperations } from '../services/filesystem/operations.js'
import { createCallbacks } from '../services/filesystem/callbacks.js'
import { encodeUint8Array, decodeBase64String } from '../services/filesystem/encoding.js'

const capabilities = window.pre.fsFunctions ?? window.et.fsFunctions
const host = Object.assign(createOperations(fetch, capabilities), {
  encodeUint8Array,
  decodeBase64String
})
const fs = Object.assign(host, createCallbacks(host))

window.fs = fs

export default fs
