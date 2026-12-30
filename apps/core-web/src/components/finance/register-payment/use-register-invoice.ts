import { can, type Access } from '@/access/access'
import { useRegisterPayments } from '@/api/register-payments'
import type { SettlementResponse } from '@/api/useInvoiceSettlement'

/**
 * The list of receipts fills the same cache entry. For members who read the settlement neither its data nor its state
 * counts: a slow or failed list must not take the payment away.
 */
const notAsked = ({ refetch }: ReturnType<typeof useRegisterPayments>) => ({ isLoading: false, isError: false, data: undefined, refetch })

/**
 * Sales, service and parts may take payments but not read the settlement: for them the register
 * endpoint says whether the company uses the register and what is still open.
 */
export function useRegisterInvoice(
  siteId: string | null | undefined,
  invoiceId: string,
  access: Access,
  settlement: SettlementResponse | undefined,
) {
  const fromRegister = !can(access, 'invoice.settlement.read') && can(access, 'cash_register.payment.take')
  const query = useRegisterPayments(siteId ?? '', invoiceId, Boolean(siteId) && fromRegister)
  const read = fromRegister ? query : notAsked(query)
  const register = read.data
  // 'REQUIRED_ACP_TSE' is what makes the invoice page offer the register dialog, for Austria too.
  if (!register?.usesRegister) {
    const usesRegister = settlement?.usesCashRegister ?? settlement?.rksvMode === 'REQUIRED_ACP_TSE'
    // A register that cannot take money yet keeps the manual view, which says why.
    const atDialog = usesRegister && !settlement?.fiscalisationBlocker
    return {
      read,
      usesRegister,
      rksvMode: atDialog ? ('REQUIRED_ACP_TSE' as const) : settlement?.rksvMode,
      outstanding: settlement?.outstanding,
      siteTimezone: settlement?.siteTimezone,
    }
  }
  return {
    read,
    usesRegister: true,
    rksvMode: 'REQUIRED_ACP_TSE' as const,
    outstanding: register.outstanding,
    siteTimezone: register.siteTimezone,
  }
}
