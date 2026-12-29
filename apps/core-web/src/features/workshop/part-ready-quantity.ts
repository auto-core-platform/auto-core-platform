/** Quantities of a part line as the API answers them; missing numbers count as nothing. */
export type PartQuantities = { qty?: number; stagedQty?: number; consumedQty?: number }

/** Stock quantities carry three decimals (litres); keeps 1.2 - 0.2 from reading as 0.9999999. */
const round = (value: number) => Math.round(value * 1000) / 1000

/**
 * AUT-4106: what of the still open quantity lies ready in the job tote. `partial` is true while the rest still has to
 * be picked. Null when nothing is staged.
 */
export function partReadyQuantity(line: PartQuantities): { ready: number; open: number; partial: boolean } | null {
  const ready = round(line.stagedQty ?? 0)
  if (ready <= 0) return null
  const open = round((line.qty ?? 0) - (line.consumedQty ?? 0))
  return { ready, open, partial: ready < open }
}
