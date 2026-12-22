import { parseTransferAmount } from './transfer-payment-form'

/**
 * Amount field of the cash/card form: prefilled with the open amount until the user types (split payment).
 * `apiAmount` is what gets booked; `blocked` when it is not a value between 0.01 and the open amount.
 */
export function settlementAmount(typed: string | null, outstanding: string | undefined, language: string) {
  const prefill = language.startsWith('de') ? outstanding?.replace('.', ',') : outstanding
  const value = typed ?? prefill ?? ''
  // Open amount unknown and nothing typed: the server collects the whole rest.
  if (typed === null && outstanding === undefined) return { value, apiAmount: undefined, blocked: false }
  const apiAmount = parseTransferAmount(value) ?? undefined
  const blocked =
    apiAmount === undefined || (outstanding !== undefined && Number(apiAmount) > Number(outstanding))
  return { value, apiAmount, blocked }
}
