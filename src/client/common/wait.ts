/**
 * wait async
 */
export default function wait (time: number) {
  return new Promise<void>(resolve => {
    setTimeout(resolve, time)
  })
}
