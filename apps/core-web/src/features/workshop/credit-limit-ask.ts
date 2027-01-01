import { fetchWorkshopCreditLimit, type WorkshopCreditLimitCheck } from '@/api/workshop/credit-limit'
import { askCreditLimitReason, type CreditLimitPayer } from '@/features/credit-limit/credit-limit-warning-store'
import { formatCurrency } from '@/lib/format'

export function creditPayersOf(check: WorkshopCreditLimitCheck): CreditLimitPayer[] {
  return check.payers.map((payer) => ({
    payerName: payer.payerName,
    limit: formatCurrency(payer.limit, 'EUR'),
    used: formatCurrency(payer.used, 'EUR'),
    documentAmount: formatCurrency(payer.documentAmount, 'EUR'),
  }))
}

/** The refusal names one payer; with several above their limit the dialog lists them all. */
async function payersOfRefusal(orderId: string, refused: CreditLimitPayer): Promise<CreditLimitPayer[]> {
  try {
    const all = creditPayersOf(await fetchWorkshopCreditLimit(orderId))
    // A payer changed by the refused step is not in the stored order yet.
    const matches = (payer: CreditLimitPayer) => payer.payerName === refused.payerName && payer.documentAmount === refused.documentAmount
    return all.length > 1 && all.some(matches) ? all : [refused]
  } catch {
    return [refused]
  }
}

/** Asks the adviser why the refused step goes on; null when they go back. The error params arrive formatted. */
export async function askReasonForRefusal(params: Record<string, string | undefined>): Promise<string | null> {
  const { orderId = '', payerName, limit = '', used = '', documentAmount = '' } = params
  return askCreditLimitReason(orderId, await payersOfRefusal(orderId, { payerName, limit, used, documentAmount }))
}
