import type { InventoryCostSummary } from '@/api/inventory'

/** The average cost counts only while valued stock is on hand; otherwise null. */
export function stockAverageOf(summary: InventoryCostSummary | undefined): number | null {
  if (!summary || summary.average_unit_cost === null || Number(summary.valued_quantity) <= 0) return null
  return Number(summary.average_unit_cost)
}
