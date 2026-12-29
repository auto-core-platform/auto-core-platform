import { useRef, useState } from 'react'
import { useOnBackOnline } from '@/hooks/useOnlineStatus'

/**
 * AUT-4083: a pick confirmed without network waits here, only as long as the drawer is open. Closing the drawer or
 * leaving the page asks first and drops it, so nothing is booked behind the user's back. While that question is open
 * nothing is booked either. `PickWaitingLeave` renders the question and watches the page.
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

  useOnBackOnline(() => {
    if (!leave) take()?.()
  })

  return {
    isWaiting,
    /** A booking that waits for the network locks the drawer like one that is being sent. */
    locks: (isSending: boolean) => isSending || isWaiting,
    /** Books at once when there is a network, else holds the booking; `wasHeld` tells the two apart. */
    book: async (send: (wasHeld: boolean) => Promise<void>) => {
      if (navigator.onLine) return send(false)
      booking.current = () => void send(true)
      setIsWaiting(true)
    },
    cancel: () => void take(),
    isHolding: () => booking.current !== null,
    askToLeave: (proceed: () => void) => setLeave(() => proceed),
    onOpenChange: (open: boolean) => {
      if (!open && booking.current) setLeave(() => () => onOpenChange(false))
      else onOpenChange(open)
    },
    isAskingToLeave: leave !== null,
    /** The question is answered with "keep waiting": a network that came back meanwhile books now. */
    stay: () => {
      setLeave(null)
      if (navigator.onLine) take()?.()
    },
    discard: () => {
      take()
      leave?.()
    },
  }
}

export type PickWaiting = ReturnType<typeof usePickWaiting>
