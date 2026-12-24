import { useEffect, useRef, useSyncExternalStore } from 'react'

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  )
}

/** Runs `callback` when the network is back; with `retryMs` also on that interval while online. */
export function useOnBackOnline(callback: () => void, retryMs?: number) {
  const callbackRef = useRef(callback)
  useEffect(() => {
    callbackRef.current = callback
  }, [callback])

  useEffect(() => {
    const run = () => callbackRef.current()
    window.addEventListener('online', run)
    const timer = retryMs
      ? setInterval(() => {
          if (navigator.onLine) run()
        }, retryMs)
      : undefined
    return () => {
      window.removeEventListener('online', run)
      clearInterval(timer)
    }
  }, [retryMs])
}
