import { can, type Access } from '@/access/access'
import { useRegisterPayments } from '@/api/register-payments'
import type { SettlementResponse } from '@/api/useInvoiceSettlement'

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
  // The list of receipts fills the same cache entry: it must not speak over a settlement that says the register is blocked.
  const register = fromRegister ? query.data : undefined
  const read = { isLoading: query.isLoading, isError: query.isError, data: register, refetch: query.refetch }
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
