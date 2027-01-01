// Module load can precede React's first commit. Use a stable callback ref
// on each usable screen so the handoff happens before that commit paints.
export function dismissLoading (): void {
  document.getElementById('content-loading')?.remove()
}
