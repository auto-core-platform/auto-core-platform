import { useState } from 'react'

import type { LoanerReturnBilling } from './LoanerReturnBillingFields'

/** Where the return's cost goes; `chosen` counts as an entry that closing must not drop silently. */
export function useLoanerReturnBilling() {
  const [billing, setBilling] = useState<LoanerReturnBilling>({ orderId: '', ownInvoice: false })
  return { billing, setBilling, chosen: billing.orderId !== '' || billing.ownInvoice }
}
