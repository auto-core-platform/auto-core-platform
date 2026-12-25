import { useEffect } from 'react'
import { registerUnsavedGuard } from '@/lib/unsaved-input'

/** Asks the browser to confirm leaving or reloading the page while `active` is true (unsaved or rejected changes). */
export function useBeforeUnloadGuard(active: boolean) {
  useEffect(() => {
    if (!active) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    const release = registerUnsavedGuard(() => true)
    return () => {
      window.removeEventListener('beforeunload', handler)
      release()
    }
  }, [active])
}
