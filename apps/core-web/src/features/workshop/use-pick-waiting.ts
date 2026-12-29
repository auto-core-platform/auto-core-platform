import { useRef, useState } from 'react'
import { useOnBackOnline } from '@/hooks/useOnlineStatus'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'

/**
 * AUT-4083: a pick confirmed without network waits here, only as long as the drawer is open. Closing the drawer or
 * leaving the page asks first and drops it, so nothing is booked behind the user's back.
 */
export function usePickWaiting(onOpenChange: (open: boolean) => void) {
  const booking = useRef<(() => void) | null>(null)
  const [isWaiting, setIsWaiting] = useState(false)
  const [leave, setLeave] = useState<(() => void) | null>(null)

  const take = () => {
    const waiting = booking.current
    booking.current = null
    setIsWaiting(false)
    setLeave(null)
    return waiting
  }

  useOnBackOnline(() => take()?.())
  useUnsavedLeaveGuard(
    () => booking.current !== null,
    (proceed) => setLeave(() => proceed),
  )

  return {
    isWaiting,
    /** Books at once when there is a network, else holds the booking; `wasHeld` tells the two apart. */
    book: async (send: (wasHeld: boolean) => Promise<void>) => {
      if (navigator.onLine) return send(false)
      booking.current = () => void send(true)
      setIsWaiting(true)
    },
    cancel: () => void take(),
    onOpenChange: (open: boolean) => {
      if (!open && booking.current) setLeave(() => () => onOpenChange(false))
      else onOpenChange(open)
    },
    isAskingToLeave: leave !== null,
    stay: () => setLeave(null),
    discard: () => {
      take()
      leave?.()
    },
  }
}

export type PickWaiting = ReturnType<typeof usePickWaiting>
