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
