import { useState } from 'react'

import type { LoanerReturnBilling } from './LoanerReturnBillingFields'

/** Where the return's cost goes; `dirty` adds that choice to the entries closing must not drop silently. */
export function useLoanerReturnBilling(formDirty: boolean) {
  const [billing, setBilling] = useState<LoanerReturnBilling>({ orderId: '', ownInvoice: false })
  return { billing, setBilling, dirty: formDirty || billing.orderId !== '' || billing.ownInvoice }
}
