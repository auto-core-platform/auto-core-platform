import { useRef } from 'react'

/**
 * One submit at a time (AUT-4016). The ref locks on the first click itself; a `pending` state only disables the
 * button after the next render, so a double click would still send twice. Check `isBusy` first and call `run`
 * before the first `await`.
 */
export function useSingleFlight() {
  const busyRef = useRef(false)
  return {
    isBusy: () => busyRef.current,
    run: async (submit: () => Promise<void>): Promise<void> => {
      busyRef.current = true
      try {
        await submit()
      } finally {
        busyRef.current = false
      }
    },
  }
}
