/** Returns true when this order shows the booking and took the request. */
type Listener = (bookingId: string) => boolean

const listeners = new Set<Listener>()

/** Subscribes the open work order to return requests of its loaner (Cmd+K and its button); returns the unsubscribe. */
export function onLoanerReturnRequest(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Asks the open work order to show its return dialog; false when no open order handles it, so the caller navigates. */
export function requestLoanerReturn(bookingId: string): boolean {
  return [...listeners].map((listener) => listener(bookingId)).some(Boolean)
}
