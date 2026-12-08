import { can, type Access } from '@/access/access'
import { parseDecimalInput } from '@/lib/decimal-input'
import { formatQuantity } from '@/lib/format'

export type CreditQuantityValidation =
  | { key: 'creditNotes.validation.invalidQuantity' }
  | { key: 'creditNotes.validation.exceedsRemaining'; params: { remaining: string } }

export function parseCreditQuantity(value: string): number | null {
  const parsed = parseDecimalInput(value)
  if (parsed === null || parsed <= 0) return null

  return parsed
}

export function validateCreditQuantity(
  value: string,
  remainingQuantity?: string,
): CreditQuantityValidation | null {
  const parsed = parseCreditQuantity(value)
  if (parsed === null) {
    return { key: 'creditNotes.validation.invalidQuantity' }
  }

  if (remainingQuantity) {
    const remaining = Number(remainingQuantity)
    if (Number.isFinite(remaining) && parsed > remaining) {
      return {
        key: 'creditNotes.validation.exceedsRemaining',
        params: { remaining: formatQuantity(remaining) },
      }
    }
  }

  return null
}

/** Creating and editing credit notes mirrors the backend `credit_note.create` permission. */
export function canManageCreditNotes(access: Access | null | undefined): boolean {
  return can(access, 'credit_note.create')
}

export function canReadCreditNotes(access: Access | null | undefined): boolean {
  return can(access, 'credit_note.read')
}
