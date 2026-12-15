type Interceptor = (proceed: () => void) => void

let interceptor: Interceptor | null = null

/** Registers the active leave guard; returns the cleanup that releases it. */
export function registerNavigationInterceptor(next: Interceptor): () => void {
  interceptor = next
  return () => {
    if (interceptor === next) interceptor = null
  }
}

/** Runs `proceed` at once, or after the active leave guard (unsaved/rejected input) is confirmed. */
export function guardedNavigation(proceed: () => void) {
  if (interceptor) interceptor(proceed)
  else proceed()
}

type PopStateInterceptor = (event: PopStateEvent) => void

let popStateInterceptor: PopStateInterceptor | null = null

/**
 * Registers the active browser back/forward guard; returns the cleanup that releases it. The listener below is added at
 * import time, so it runs before the router's own popstate listener and can stop the event with `stopImmediatePropagation`.
 */
export function registerPopStateInterceptor(next: PopStateInterceptor): () => void {
  popStateInterceptor = next
  return () => {
    if (popStateInterceptor === next) popStateInterceptor = null
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => popStateInterceptor?.(event))
}

function isPlainLeftClick(event: MouseEvent): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey
}

function sameTabAnchor(event: MouseEvent): HTMLAnchorElement | null {
  const anchor = (event.target as Element | null)?.closest?.('a[href]')
  const sameTab = anchor instanceof HTMLAnchorElement && (!anchor.target || anchor.target === '_self')
  return sameTab ? anchor : null
}

/** In-app path (with search and hash) of a plain click on a same-tab link to another page of this app, else null. */
export function internalLinkTarget(event: MouseEvent): string | null {
  const anchor = isPlainLeftClick(event) ? sameTabAnchor(event) : null
  const url = anchor ? new URL(anchor.href, window.location.href) : null
  if (!url || url.origin !== window.location.origin) return null
  const target = url.pathname + url.search + url.hash
  return target === window.location.pathname + window.location.search + window.location.hash ? null : target
}
