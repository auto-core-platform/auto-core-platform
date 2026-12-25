import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerUnsavedGuard } from '@/lib/unsaved-input'
import { internalLinkTarget, registerNavigationInterceptor, registerPopStateInterceptor } from '@/lib/navigation-guard'

type Ask = (proceed: () => void) => void

function historyIndex(state: unknown): number | null {
  const idx = (state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' ? idx : null
}

/**
 * Asks (through `ask`) before entries that are not saved get lost: reload/tab close via the browser prompt, in-app links,
 * sidebar and browser back/forward. `hasUnsaved` is read when the event happens. The app uses a non-data router
 * (no `useBlocker`), so back/forward is held by restoring the history position until the dialog is answered.
 */
export function useUnsavedLeaveGuard(hasUnsaved: () => boolean, ask: Ask) {
  const navigate = useNavigate()
  const latest = useRef({ hasUnsaved, ask })
  const bypass = useRef(false)
  /** Set while the history position is being restored; runs once the browser is back on the page's entry. */
  const restoring = useRef<(() => void) | null>(null)
  const currentIdx = useRef(historyIndex(window.history.state))
  useEffect(() => {
    latest.current = { hasUnsaved, ask }
    // The page may push entries of its own while mounted (section links), so the index is read after every render.
    if (!restoring.current) currentIdx.current = historyIndex(window.history.state)
  })
  useEffect(() => registerUnsavedGuard(() => latest.current.hasUnsaved()), [])

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!latest.current.hasUnsaved()) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [])

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!latest.current.hasUnsaved()) return
      const target = internalLinkTarget(event)
      if (!target) return
      // preventDefault only: the Link skips navigation, and item handlers (closing the mobile sheet) still run.
      event.preventDefault()
      latest.current.ask(() => navigate(target))
    }
    document.addEventListener('click', onClick, true)
    const release = registerNavigationInterceptor((proceed) => {
      if (latest.current.hasUnsaved()) latest.current.ask(proceed)
      else proceed()
    })
    return () => {
      document.removeEventListener('click', onClick, true)
      release()
    }
  }, [navigate])

  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const afterRestore = restoring.current
      if (afterRestore) {
        restoring.current = null
        event.stopImmediatePropagation()
        afterRestore()
        return
      }
      const nextIdx = historyIndex(event.state)
      if (bypass.current || !latest.current.hasUnsaved()) {
        bypass.current = false
        currentIdx.current = nextIdx
        return
      }
      event.stopImmediatePropagation()
      const delta = currentIdx.current !== null && nextIdx !== null ? nextIdx - currentIdx.current : -1
      // Ask only after the restore: an answer that comes at once must not overtake it.
      restoring.current = () =>
        latest.current.ask(() => {
          bypass.current = true
          window.history.go(delta)
        })
      window.history.go(-delta)
    }
    return registerPopStateInterceptor(onPop)
  }, [])

  /** Call before a confirmed history jump (`navigate(-1)`): the next popstate is the page's own and must not ask again. */
  return {
    allowNextPop: () => {
      bypass.current = true
    },
  }
}
