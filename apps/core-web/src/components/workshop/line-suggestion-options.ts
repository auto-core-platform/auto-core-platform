import type { AvailableStandardFee } from '@/api/standard-fees'
import type { CatalogLaborSearchItem, CatalogPartSearchItem, WorkshopLineItemType } from '@/api/types'
import { currentPart, decideSearchEnter, looksLikePartNumber } from './line-search-enter'

export type LineOption = { key: string } & (
  | { kind: 'labor'; operation: CatalogLaborSearchItem }
  | { kind: 'part'; part: CatalogPartSearchItem }
  | { kind: 'fee'; fee: AvailableStandardFee }
  | { kind: 'freeText'; type: WorkshopLineItemType }
)

export interface LineHits {
  labor: readonly CatalogLaborSearchItem[]
  parts: readonly CatalogPartSearchItem[]
  fees: readonly AvailableStandardFee[]
}

const FREE_TEXT_TYPES: WorkshopLineItemType[] = ['LABOR', 'PART', 'FEE']
/** A number is most likely a part. */
const FREE_TEXT_TYPES_FOR_NUMBER: WorkshopLineItemType[] = ['PART', 'LABOR', 'FEE']

/** All choices in the order they are shown; the typed text as a line comes last. */
export function lineOptions({ labor, parts, fees }: LineHits, text: string): LineOption[] {
  const freeTextTypes = looksLikePartNumber(text) ? FREE_TEXT_TYPES_FOR_NUMBER : FREE_TEXT_TYPES
  return [
    ...labor.map((operation) => ({ kind: 'labor' as const, key: `labor-${operation.id}`, operation })),
    ...parts.map((part) => ({ kind: 'part' as const, key: `part-${part.id}`, part })),
    ...fees.map((fee) => ({ kind: 'fee' as const, key: `fee-${fee.id}`, fee })),
    ...freeTextTypes.map((type) => ({ kind: 'freeText' as const, key: `free-${type}`, type })),
  ]
}

/** The part that Enter puts on the task without another question, or null. */
export function partMeant(text: string, { labor, parts, fees }: LineHits): CatalogPartSearchItem | null {
  const decision = decideSearchEnter(text, { parts, laborCount: labor.length, feeCount: fees.length })
  return decision.kind === 'add' ? decision.part : null
}

/**
 * AUT-4058: what picking a part row adds. A superseded part without stock gives the current part of its chain; with
 * stock left it stays selectable as itself.
 */
export function pickedPart(part: CatalogPartSearchItem, options: readonly LineOption[]): CatalogPartSearchItem {
  if (!part.supersededBy || part.quantityOnHand > 0) return part
  return currentPart(part, options.flatMap((option) => (option.kind === 'part' ? [option.part] : [])))
}

/** The marked choice: what the arrow keys chose, else the part that is meant, else the first one. */
export function activeOptionIndex(options: readonly LineOption[], chosenKey: string | null, meant: CatalogPartSearchItem | null): number {
  const wanted = chosenKey ?? (meant ? `part-${meant.id}` : null)
  return Math.max(0, options.findIndex((option) => option.key === wanted))
}

/** A returned text was marked, so the first character of the next scan replaced it. */
export function wasReplaced(returned: string | null, value: string): returned is string {
  return returned !== null && returned.length > 1 && value.length === 1
}
