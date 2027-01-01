import { normalizeApiError } from '@/api/api-error'

/**
 * AUT-4907: sends a step that releases work to the shop. Above the credit limit the server refuses it; the adviser
 * is asked for a reason and the same step is sent again with it. Going back keeps the refusal. `held` keeps the
 * reason when the same step is sent again for another question, so it is asked only once.
 * The order calls are in the startup bundle, so the asking part loads only on a refusal.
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
    const { askReasonForRefusal } = await import('./credit-limit-ask')
    const creditLimitReason = await askReasonForRefusal(apiError.params)
    if (!creditLimitReason) throw error
    held.creditLimitReason = creditLimitReason
    return send({ ...held })
  }
}
