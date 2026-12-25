import { useState } from 'react'

/** AUT-4066: an invoice over 0 needs its own tick; closing the dialog takes it back. */
export function useZeroTotalConfirm(open: boolean, gross: number) {
  const [confirmed, setConfirmed] = useState(false)
  if (!open && confirmed) setConfirmed(false)
  const isZero = gross === 0
  return { isZero, confirmed, setConfirmed, missing: isZero && !confirmed }
}
