import { useCallback, useEffect, useRef, useState } from 'react'

import { hasInvalidDateText } from '@/components/ui/date-guard'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'

type AutoSaveLeaveGuardOptions = {
  /** Saves a waiting change now; resolves `false` when it could not be saved. */
  flush: () => Promise<boolean>
  hasPendingSave: () => boolean
  saveFailed: boolean
  isInputInvalid: () => boolean
}

/**
 * Leaving an autosaving form (link, sidebar, Strg+K, browser back, reload): a waiting change is saved at once and the
 * navigation continues. Only when that is not possible (invalid input, failed save) the user is asked. While a date text
 * is no date nothing is sent, because the form still holds the date before it.
 */
export function useAutoSaveLeaveGuard(options: AutoSaveLeaveGuardOptions) {
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })
  /** Latest requested navigation while a save is awaited; a second request replaces the first. */
  const requested = useRef<(() => void) | null>(null)
  const [blocked, setBlocked] = useState<(() => void) | null>(null)

  const saveThenProceed = useCallback(async (proceed: () => void) => {
    const waiting = requested.current !== null
    requested.current = proceed
    if (waiting) return
    let saved = false
    while (!hasInvalidDateText()) {
      saved = await latest.current.flush()
      if (!latest.current.hasPendingSave()) break
    }
    const action = requested.current
    requested.current = null
    if (saved && !latest.current.isInputInvalid()) action()
    else setBlocked(() => action)
  }, [])

  useUnsavedLeaveGuard(
    () => {
      const { hasPendingSave, saveFailed, isInputInvalid } = latest.current
      return hasPendingSave() || saveFailed || isInputInvalid() || hasInvalidDateText()
    },
    (proceed) => void saveThenProceed(proceed),
  )

  // Reload and tab close cannot wait; the request goes out while the browser asks.
  useEffect(() => {
    const onBeforeUnload = () => {
      if (latest.current.hasPendingSave() && !hasInvalidDateText()) void latest.current.flush()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const cancel = useCallback(() => setBlocked(null), [])
  const discard = useCallback(() => {
    setBlocked(null)
    blocked?.()
  }, [blocked])
  return { dialogOpen: blocked !== null, cancel, discard }
}
