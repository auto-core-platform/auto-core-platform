import type { NewSupplierReturn } from '@/api/supplier-returns'
import { readQuantity } from './return-forms'

export type NewReturnDraft = {
  vendorId: string
  source: NewSupplierReturn['source']
  search: string
  itemId: string
  partNumber: string
  description: string
  reason: NonNullable<NewSupplierReturn['lines'][number]['reason']>
  quantity: string
  workshopOrderNumber: string
}

export const emptyNewReturn: NewReturnDraft = {
  vendorId: '',
  source: 'STOCK',
  search: '',
  itemId: '',
  partNumber: '',
  description: '',
  reason: 'NOT_NEEDED',
  quantity: '1',
  workshopOrderNumber: '',
}

export type NewReturnProblem = 'vendor' | 'part' | 'quantity' | null

/** From stock the part must be an inventory item; a fitted part may be described by number or text. */
export function newReturnProblem(draft: NewReturnDraft): NewReturnProblem {
  if (!draft.vendorId) return 'vendor'
  const named = draft.source === 'STOCK' ? draft.itemId : draft.itemId || draft.partNumber.trim() || draft.description.trim()
  if (!named) return 'part'
  const quantity = readQuantity(draft.quantity)
  return quantity === null || quantity <= 0 ? 'quantity' : null
}

export function newReturnBody(draft: NewReturnDraft): NewSupplierReturn {
  const fitted = draft.source === 'AFTER_INSTALLATION'
  return {
    vendorId: draft.vendorId,
    source: draft.source,
    workshopOrderNumber: (fitted && draft.workshopOrderNumber.trim()) || undefined,
    lines: [{
      catalogItemId: draft.itemId || undefined,
      partNumber: draft.itemId ? undefined : draft.partNumber.trim() || undefined,
      description: draft.itemId ? undefined : draft.description.trim() || undefined,
      reason: draft.reason,
      quantity: readQuantity(draft.quantity)!,
    }],
  }
}
