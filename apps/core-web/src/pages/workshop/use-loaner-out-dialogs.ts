import { useState } from 'react'

import type { LoanerBooking } from '@/api/loaner-vehicles'

type OutDialog = { kind: 'extend' | 'linkOrder' | 'contact'; booking: LoanerBooking }

/** The dialog open for one booking: a new return date, its workshop order or a call to the customer. */
export function useLoanerOutDialogs() {
  const [dialog, setDialog] = useState<OutDialog | null>(null)
  const bookingOf = (kind: OutDialog['kind']) => (dialog?.kind === kind ? dialog.booking : null)
  return {
    extendBooking: bookingOf('extend'),
    linkOrderBooking: bookingOf('linkOrder'),
    contactBooking: bookingOf('contact'),
    openContact: (booking: LoanerBooking) => setDialog({ kind: 'contact', booking }),
    openExtend: (booking: LoanerBooking) => setDialog({ kind: 'extend', booking }),
    openLinkOrder: (booking: LoanerBooking) => setDialog({ kind: 'linkOrder', booking }),
    close: () => setDialog(null),
  }
}
