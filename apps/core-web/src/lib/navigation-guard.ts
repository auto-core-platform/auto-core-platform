type Interceptor = (proceed: () => void) => void

/** Leave guards in the order they registered; releasing one leaves the others in place. */
const interceptors: Interceptor[] = []

function register<T>(stack: T[], next: T): () => void {
  stack.push(next)
  return () => {
    const index = stack.lastIndexOf(next)
    if (index >= 0) stack.splice(index, 1)
  }
}

/** Registers a leave guard; returns the cleanup that releases it. */
export function registerNavigationInterceptor(next: Interceptor): () => void {
  return register(interceptors, next)
}

/** Runs `proceed` at once, or after every leave guard with unsaved or rejected input is confirmed, newest first. */
export function guardedNavigation(proceed: () => void) {
  const ask = [...interceptors].reduce<() => void>((then, interceptor) => () => interceptor(then), proceed)
  ask()
}

type PopStateInterceptor = (event: PopStateEvent) => void

const popStateInterceptors: PopStateInterceptor[] = []

/**
 * Registers a browser back/forward guard; returns the cleanup that releases it. The listener below is added at import
 * time, so it runs before the router's own popstate listener and can stop the event with `stopImmediatePropagation`.
 */
export function registerPopStateInterceptor(next: PopStateInterceptor): () => void {
  return register(popStateInterceptors, next)
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => {
    // Newest first, until one of them holds the event back.
    for (const interceptor of [...popStateInterceptors].reverse()) {
      interceptor(event)
      if (event.cancelBubble) return
    }
  })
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
