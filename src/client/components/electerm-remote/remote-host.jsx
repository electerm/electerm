import { useEffect } from 'react'
import { initHost } from './host'

export default function RemoteHost () {
  useEffect(initHost, [])
  return null
}
