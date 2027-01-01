import type { PrintRepairOrderPayload, RepairOrderDraft, RepairOrderPriceMode } from '@/api/workshop-repair-order'
import { amountToText, readAmount } from '@/lib/amount-input'

export type RepairOrderLocale = PrintRepairOrderPayload['locale']

export type RepairOrderForm = {
  locale: RepairOrderLocale
  priceMode: RepairOrderPriceMode | null
  limit: string
  wishedDate: string
  name: string
}

export function toLocale(language: string): RepairOrderLocale {
  return language.startsWith('en') ? 'en' : 'de'
}

/** A limit on the order wins over the entered lines; without either nothing is chosen for the customer. */
function defaultPriceMode(draft: RepairOrderDraft): RepairOrderPriceMode | null {
  if (draft.approvalLimitCents) return 'UPPER_LIMIT'
  return draft.linesTotalGrossCents === null ? null : 'LINES'
}

export function initialRepairOrderForm(draft: RepairOrderDraft, language: string): RepairOrderForm {
  return {
    locale: draft.customer?.preferred_language ?? toLocale(language),
    priceMode: defaultPriceMode(draft),
    limit: draft.approvalLimitCents ? amountToText(draft.approvalLimitCents / 100) : '',
    wishedDate: draft.wishedDateDefault ?? '',
    name: draft.customer?.name ?? '',
  }
}

/** The typed upper limit in cents; null while it is empty, unreadable or not above zero. */
export function limitCents(text: string): number | null {
  const amount = readAmount(text)
  return amount ? Math.round(amount * 100) : null
}

/** What is still missing of the price choice, as a `repairOrder.missing` key. */
export function priceBlocker(form: RepairOrderForm): 'price' | 'limit' | null {
  if (!form.priceMode) return 'price'
  return form.priceMode === 'UPPER_LIMIT' && limitCents(form.limit) === null ? 'limit' : null
}

export function signBlocker(form: RepairOrderForm, hasInk: boolean): 'price' | 'limit' | 'name' | 'signature' | null {
  const price = priceBlocker(form)
  if (price) return price
  if (!form.name.trim()) return 'name'
  return hasInk ? null : 'signature'
}

/** The choices sent to print and to sign; only when `priceBlocker` is null. */
export function repairOrderPayload(form: RepairOrderForm): PrintRepairOrderPayload {
  const priceMode = form.priceMode as RepairOrderPriceMode
  return {
    locale: form.locale,
    priceMode,
    ...(priceMode === 'UPPER_LIMIT' && { upperLimitCents: limitCents(form.limit) ?? undefined }),
    ...(form.wishedDate && { wishedDate: form.wishedDate }),
  }
}
