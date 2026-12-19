import { useCallback, useEffect, useRef } from 'react'

/** A callback with a fixed identity that always runs the latest `fn`, so a palette entry is not republished on every render. */
export function useStableRun<TArgs extends unknown[]>(fn: (...args: TArgs) => void): (...args: TArgs) => void {
  const ref = useRef(fn)
  useEffect(() => {
    ref.current = fn
  })
  return useCallback((...args: TArgs) => ref.current(...args), [])
}
