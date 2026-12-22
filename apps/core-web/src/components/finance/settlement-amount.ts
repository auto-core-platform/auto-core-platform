import { amountBlocker, parseTransferAmount } from './transfer-payment-form'

/**
 * Amount field of the cash/card form: prefilled with the open amount until the user types (split payment).
 * `apiAmount` is what gets booked; `blocker` names why it cannot be, as in the transfer dialog.
 */
export function settlementAmount(typed: string | null, outstanding: string | undefined, language: string) {
  const prefill = language.startsWith('de') ? outstanding?.replace('.', ',') : outstanding
  const value = typed ?? prefill ?? ''
  // Open amount unknown and nothing typed: the server collects the whole rest.
  if (typed === null && outstanding === undefined) return { value, apiAmount: undefined, blocker: null }
  const apiAmount = parseTransferAmount(value) ?? undefined
  return { value, apiAmount, blocker: amountBlocker(value, outstanding === undefined ? undefined : Number(outstanding)) }
}
