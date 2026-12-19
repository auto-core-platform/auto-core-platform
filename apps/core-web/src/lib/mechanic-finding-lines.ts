import type { WorkshopTask } from '@/api/types'
import type { ReplaceWorkshopTaskLineItemPayload } from '@/api/workshop'
import { withoutCancelledLineItems } from '@/lib/cancelled-line-item'

/** A line the mechanic proposed with a finding (net unit price in euros). */
export type FindingLine = {
  type: 'PART' | 'LABOR'
  itemNo: string
  description: string
  qty: number
  unitPrice: number
  laborOperationId: string | null
}

const toRow = (value: unknown): Record<string, unknown> => Object(value) as Record<string, unknown>

/** Proposed lines as the API and the stored proposal payload carry them (snake_case, price in cents). */
export function parseFindingLines(raw: unknown): FindingLine[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    const row = toRow(entry)
    if (
      (row.type !== 'PART' && row.type !== 'LABOR') ||
      typeof row.item_no !== 'string' ||
      typeof row.description !== 'string' ||
      typeof row.quantity !== 'number' ||
      typeof row.unit_price_cents !== 'number'
    ) {
      return []
    }
    return [
      {
        type: row.type,
        itemNo: row.item_no,
        description: row.description,
        qty: row.quantity,
        unitPrice: row.unit_price_cents / 100,
        laborOperationId: typeof row.labor_operation_id === 'string' ? row.labor_operation_id : null,
      },
    ]
  })
}

export function findingLinesTotalNet(lines: FindingLine[]): number {
  return Math.round(lines.reduce((sum, line) => sum + line.qty * line.unitPrice * 100, 0)) / 100
}

const sameLine = (a: { itemNo?: string; description?: string }, b: FindingLine) =>
  a.itemNo === b.itemNo && a.description === b.description

/** The proposed lines the task does not have yet (matched by item number and text). */
export function missingFindingLines(task: WorkshopTask, lines: FindingLine[]): FindingLine[] {
  const existing = task.lineItems ?? []
  return lines.filter((line) => !existing.some((item) => sameLine(item, line)))
}

/** True once every proposed line is on the task (matched by item number and text), so a second click adds nothing. */
export function findingLinesAdopted(task: WorkshopTask | undefined, lines: FindingLine[]): boolean {
  if (!task || lines.length === 0) return false
  const existing = task.lineItems ?? []
  return lines.every((line) => existing.some((item) => sameLine(item, line)))
}

/** The task's own lines (kept by id) plus the proposed ones as new lines, ready for the line-items save. */
export function buildAdoptPayload(task: WorkshopTask, lines: FindingLine[]): ReplaceWorkshopTaskLineItemPayload[] {
  const current = withoutCancelledLineItems(task.lineItems ?? []).map(
    (item): ReplaceWorkshopTaskLineItemPayload => ({
      id: item.id,
      type: item.type,
      itemNo: item.itemNo,
      description: item.description,
      qty: item.qty,
      unitPrice: item.unitPrice,
      laborOperationId: item.laborOperationId,
      standardAw: item.standardAw ?? null,
      actualHours: item.actualHours ?? null,
      internalCostRate: item.internalCostRate ?? null,
    }),
  )
  const added = lines.map(
    (line): ReplaceWorkshopTaskLineItemPayload => ({
      type: line.type,
      itemNo: line.itemNo,
      description: line.description,
      qty: line.qty,
      unitPrice: line.unitPrice,
      laborOperationId: line.laborOperationId,
    }),
  )
  return [...current, ...added]
}
