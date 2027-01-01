import type { Attachment } from '../../types/database'

export interface DraftAttachment extends Attachment {
  id: string
  loading: boolean
  content?: string
}

const imageTypes: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
}

export function attachmentImageType (file: Pick<File, 'type' | 'name'>) {
  if (file.type.startsWith('image/')) return file.type
  const extension = /\.([a-z]+)$/i.exec(file.name)?.[1].toLowerCase()
  return extension && Object.hasOwn(imageTypes, extension) ? imageTypes[extension] : ''
}

export const MAX_IMAGE_TOTAL_SIZE = 5 * 1024 * 1024
export const MAX_ATTACHMENT_FILE_SIZE = 50 * 1024
export const MAX_ATTACHMENT_TOTAL_SIZE = 100 * 1024

const BINARY_SNIFF_LEN = 8 * 1024
const decoder = new TextDecoder('utf-8')

// binary check: null byte anywhere, or too many control chars
function looksLikeText (buf: ArrayBuffer) {
  const len = Math.min(buf.byteLength, BINARY_SNIFF_LEN)
  if (!len) {
    return false
  }
  const arr = new Uint8Array(buf, 0, len)
  let control = 0
  for (const b of arr) {
    if (b === 0) {
      return false
    }
    if (b < 9 || (b > 13 && b < 32)) {
      control++
    }
  }
  return control / len <= 0.1
}

// trailing U+FFFD means a multi-byte char got cut at the size boundary
function stripTrailingBadChars (str: string) {
  let end = str.length
  while (end > 0 && str[end - 1] === '\uFFFD') {
    end--
  }
  return str.slice(0, end)
}

export async function readAttachment (file: File, imageType: string, pasted = false) {
  if (imageType) {
    if (!Object.values(imageTypes).includes(imageType)) {
      throw new Error('Supported image formats are PNG, JPEG, WebP and GIF.')
    }
    if (pasted && !window.et.isWebApp) {
      const tempImage = await window.pre.runGlobalAsync('stageChatImage', imageType, await file.arrayBuffer())
      if (!tempImage) throw new Error('Could not save pasted image')
      return { tempImage }
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result)
        else reject(new Error('Could not read image'))
      }
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(file.slice(0, file.size, imageType))
    })
    return { dataUrl }
  }
  const buf = await file.slice(0, MAX_ATTACHMENT_FILE_SIZE).arrayBuffer()
  if (!looksLikeText(buf)) {
    throw new Error('Choose a text file or a PNG, JPEG, WebP or GIF image.')
  }
  const truncated = file.size > MAX_ATTACHMENT_FILE_SIZE
  let content = stripTrailingBadChars(decoder.decode(buf))
  if (truncated) {
    content += '\n...[truncated]'
  }
  return { content, truncated }
}

export function formatSize (n: number) {
  if (n < 1024) {
    return n + ' B'
  }
  const kb = (n / 1024).toFixed(1)
  if (Number(kb) < 1024) {
    return kb + ' KB'
  }
  return (n / 1024 / 1024).toFixed(1) + ' MB'
}

export function buildAttachmentsBlock (attachments: readonly DraftAttachment[]) {
  if (!attachments || !attachments.length) {
    return ''
  }
  return attachments.filter(a => !a.dataUrl && !a.tempImage).map(a => {
    const name = String(a.name).replace(/"/g, "'")
    const attr = a.truncated ? ' truncated="true"' : ''
    return `<file name="${name}"${attr}>\n${a.content}\n</file>`
  }).join('\n\n')
}
