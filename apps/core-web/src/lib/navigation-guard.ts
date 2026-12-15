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
