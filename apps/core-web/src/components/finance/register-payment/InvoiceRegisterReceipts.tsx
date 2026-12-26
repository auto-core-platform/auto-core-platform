import { useAccess } from '@/access/use-access'
import type { SettlementResponse } from '@/api/useInvoiceSettlement'
import { RegisterPaymentsCard } from './RegisterPaymentsCard'
import { useRegisterInvoice } from './use-register-invoice'

/** AUT-4489: the receipts of the German register on the invoice page. */
export function InvoiceRegisterReceipts({
  settlement,
  siteId,
  invoiceId,
}: {
  settlement?: SettlementResponse
  siteId: string | null
  invoiceId: string
}) {
  const access = useAccess()
  const { rksvMode, siteTimezone } = useRegisterInvoice(siteId, invoiceId, access, settlement)
  if (rksvMode !== 'REQUIRED_ACP_TSE' || !siteId) return null
  return <RegisterPaymentsCard siteId={siteId} invoiceId={invoiceId} timeZone={siteTimezone} />
}
