import { normalizeApiError } from '@/api/api-error'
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

/**
 * AUT-4907: sends a step that releases work to the shop. Above the credit limit the server refuses it; the adviser
 * is asked for a reason and the same step is sent again with it. Going back keeps the refusal. `held` keeps the
 * reason when the same step is sent again for another question, so it is asked only once.
 */
export async function withCreditLimitReason<T>(
  send: (extra: { creditLimitReason?: string }) => Promise<T>,
  held: { creditLimitReason?: string } = {},
): Promise<T> {
  try {
    return await send({ ...held })
  } catch (error) {
    const apiError = normalizeApiError(error)
    if (apiError?.code !== 'CUSTOMER_CREDIT_LIMIT_EXCEEDED') throw error
    const { orderId = '', payerName, limit = '', used = '', documentAmount = '' } = apiError.params
    // The error params arrive formatted already.
    const payers = await payersOfRefusal(orderId, { payerName, limit, used, documentAmount })
    const creditLimitReason = await askCreditLimitReason(orderId, payers)
    if (!creditLimitReason) throw error
    held.creditLimitReason = creditLimitReason
    return send({ ...held })
  }
}
