type Listener = (bookingId: string) => void

const listeners = new Set<Listener>()

/** Subscribes the open work order to return requests of its loaner (Cmd+K and its button); returns the unsubscribe. */
export function onLoanerReturnRequest(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Asks the open work order to show its return dialog; false when no order is open, so the caller can navigate. */
export function requestLoanerReturn(bookingId: string): boolean {
  if (listeners.size === 0) return false
  listeners.forEach((listener) => listener(bookingId))
  return true
}
