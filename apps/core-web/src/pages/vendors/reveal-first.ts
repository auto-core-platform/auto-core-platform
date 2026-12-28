/** Scrolls the first match into the middle of the view, clear of sticky bars, and focuses it when it is a field. */
export function revealFirst(container: HTMLElement | null, selector: string) {
  const target = container?.querySelector<HTMLElement>(selector)
  if (!target) return
  target.focus({ preventScroll: true })
  target.scrollIntoView?.({ block: 'center' })
}
