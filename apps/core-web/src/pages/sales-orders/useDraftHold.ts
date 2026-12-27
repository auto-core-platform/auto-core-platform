import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * Holds back the autosave of the new-order page while something needs the user's "Done". The release is for that
 * one "Done" and the decision as it stood: any change of `decision` holds the draft again.
 */
export function useDraftHold<Payload>({
  held,
  blocked,
  payload,
  decision,
}: {
  /** The draft must not save by itself. */
  held: boolean
  /** "Done" may not release it either. */
  blocked: boolean
  /** What the released save sends along. */
  payload: () => Payload | undefined
  decision: string
}) {
  const wantedRef = useRef(held)
  const heldRef = useRef(false)
  const payloadRef = useRef<Payload | undefined>(undefined)

  const hold = useCallback(() => {
    heldRef.current = wantedRef.current
    payloadRef.current = undefined
  }, [])

  useLayoutEffect(() => {
    wantedRef.current = held
    hold()
  }, [hold, held, decision])

  const isHeld = useCallback(() => heldRef.current, [])
  const releasedPayload = useCallback(() => payloadRef.current, [])

  /** False while the block stands; otherwise the draft may be saved. */
  const release = () => {
    if (blocked) return false
    payloadRef.current = payload()
    heldRef.current = false
    return true
  }

  return { isHeld, releasedPayload, release, hold }
}
