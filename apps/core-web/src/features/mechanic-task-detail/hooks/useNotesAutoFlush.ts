import { useEffect, useRef } from 'react'
import { getErrorStatus } from '@/lib/error-utils'

/** Weak Wi-Fi drops requests while the browser stays "online", so the retry is also timed. */
export const NOTES_SAVE_RETRY_MS = 5_000

/** No answer or a server fault can pass; a refusal (4xx) would be refused again. */
export function isRetryableSaveError(error: unknown): boolean {
  const status = getErrorStatus(error)
  return status === null || status >= 500 || status === 408 || status === 429
}

/**
 * Sends open notes without a tap: after a failed save (timed and on reconnect), and at once when the
 * page is left (other route, app in the background, tab closed).
 */
export function useNotesAutoFlush(flush: () => Promise<boolean>, retryPending: boolean) {
  const flushRef = useRef(flush)

  useEffect(() => {
    flushRef.current = flush
  })

  useEffect(() => {
    if (!retryPending) return
    const retry = () => void flushRef.current()
    const timer = setTimeout(retry, NOTES_SAVE_RETRY_MS)
    window.addEventListener('online', retry)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', retry)
    }
  }, [retryPending])

  useEffect(() => {
    const leave = () => void flushRef.current()
    const hide = () => {
      if (document.visibilityState === 'hidden') leave()
    }
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', hide)
      leave()
    }
  }, [])
}
