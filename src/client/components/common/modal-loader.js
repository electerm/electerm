// Chromium caches failed module fetches by URL even after React.lazy is
// recreated. On the next open, retry only the dialog's own same-origin
// Vite preload with a fresh URL. Never import a URL supplied by an error.
export default function modalLoader (name, load) {
  let request
  let retryUrl
  let attempt = 0
  return () => {
    if (request) return request
    const result = retryUrl
      ? import(/* @vite-ignore */ `${retryUrl}?retry=${++attempt}`)
      : load()
    request = result.catch(error => {
      request = null
      if (!retryUrl && error instanceof TypeError) {
        const prefix = window.location.origin + '/chunk/' + name + '-'
        const links = document.querySelectorAll('link[rel="modulepreload"]')
        retryUrl = Array.from(links).find(({ href }) =>
          href.startsWith(prefix) && href.endsWith('.js') && error.message.endsWith(href)
        )?.href
      }
      throw error
    })
    return request
  }
}
