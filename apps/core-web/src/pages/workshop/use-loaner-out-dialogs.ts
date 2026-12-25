import { useState } from 'react'

import type { LoanerBooking } from '@/api/loaner-vehicles'

type OutDialog = { kind: 'extend' | 'linkOrder'; booking: LoanerBooking }

/** The dialog open for a car that is out: a new return date or its workshop order. */
export function useLoanerOutDialogs() {
  const [dialog, setDialog] = useState<OutDialog | null>(null)
  const bookingOf = (kind: OutDialog['kind']) => (dialog?.kind === kind ? dialog.booking : null)
  return {
    extendBooking: bookingOf('extend'),
    linkOrderBooking: bookingOf('linkOrder'),
    openExtend: (booking: LoanerBooking) => setDialog({ kind: 'extend', booking }),
    openLinkOrder: (booking: LoanerBooking) => setDialog({ kind: 'linkOrder', booking }),
    close: () => setDialog(null),
  }
}
