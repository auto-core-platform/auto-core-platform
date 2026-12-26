import { normalizeApiError } from '@/api/api-error'

/** The successor as the dialogs show it: the article's id and part number. */
export type SuccessorRef = { id: string; sku: string }

/** EAN, OE numbers and successor as typed; `oemDraft` is an OE number not yet added to the list. */
export type ItemNumbersValue = {
  ean: string
  oemNumbers: string[]
  oemDraft: string
  successor: SuccessorRef | null
}

export const EMPTY_ITEM_NUMBERS: ItemNumbersValue = { ean: '', oemNumbers: [], oemDraft: '', successor: null }

/** The list including a number still standing in the input, so saving does not lose it. */
export function withOemDraft({ oemNumbers, oemDraft }: Pick<ItemNumbersValue, 'oemNumbers' | 'oemDraft'>): string[] {
  const next = oemDraft.trim()
  return !next || oemNumbers.includes(next) ? oemNumbers : [...oemNumbers, next]
}

/** The fields of a create; empty ones are left out. */
export function newItemNumbers(value: ItemNumbersValue) {
  const ean = value.ean.trim()
  const oemNumbers = withOemDraft(value)
  return {
    ...(ean ? { ean } : {}),
    ...(oemNumbers.length ? { oem_numbers: oemNumbers } : {}),
    ...(value.successor ? { superseded_by_id: value.successor.id } : {}),
  }
}

/** The fields of an edit; only changed ones are sent, null clears. */
export function changedItemNumbers(base: ItemNumbersValue, value: ItemNumbersValue) {
  const ean = value.ean.trim()
  const oemNumbers = withOemDraft(value)
  return {
    ...(ean === base.ean ? {} : { ean: ean || null }),
    ...(JSON.stringify(oemNumbers) === JSON.stringify(base.oemNumbers) ? {} : { oem_numbers: oemNumbers }),
    ...(value.successor?.id === base.successor?.id ? {} : { superseded_by_id: value.successor?.id ?? null }),
  }
}

/** The article that already holds the EAN, as named by a refused save. */
export type EanConflict = { ean: string; sku: string; itemId: string }

export function eanConflictOf(error: unknown): EanConflict | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== 'INVENTORY_ITEM_EAN_EXISTS') return null
  const { ean = '', sku = '', itemId = '' } = normalized.params
  return { ean, sku, itemId }
}
