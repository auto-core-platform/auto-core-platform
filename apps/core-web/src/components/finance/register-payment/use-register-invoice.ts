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
  const register = useRegisterPayments(siteId ?? '', invoiceId, Boolean(siteId) && fromRegister).data
  if (!register?.usesRegister) {
    return {
      rksvMode: settlement?.rksvMode,
      outstanding: settlement?.outstanding,
      siteTimezone: settlement?.siteTimezone,
    }
  }
  return {
    rksvMode: 'REQUIRED_ACP_TSE' as const,
    outstanding: register.outstanding,
    siteTimezone: register.siteTimezone,
  }
}
