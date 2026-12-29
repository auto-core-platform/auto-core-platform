import type { WorkshopPickAvailabilityBin, WorkshopPickAvailabilityLine } from '@/api/workshop'

export interface PickBinShare {
  bin: WorkshopPickAvailabilityBin
  quantity: number
}

type PickItem = { workshopTaskLineItemId: string; quantity: number; sourceLocationId?: string }

const toThousandths = (value: number | string) => Math.round(Number(value) * 1000)

/** The chosen bin, unless the line no longer offers it. */
export function findChosenBin(bins: readonly WorkshopPickAvailabilityBin[], chosenId: string | undefined) {
  return bins.find((bin) => bin.id === chosenId)
}

/**
 * Which bin gives how much of `quantity`: the chosen bin as far as it goes, then the server's suggestion, then
 * whatever else holds stock. Without a choice this is the order the server books in.
 */
export function splitPickBins(
  bins: readonly WorkshopPickAvailabilityBin[],
  quantity: number,
  chosenId?: string,
): PickBinShare[] {
  const chosen = findChosenBin(bins, chosenId)
  let remaining = toThousandths(quantity)
  const taken = new Map<WorkshopPickAvailabilityBin, number>()
  const take = (bin: WorkshopPickAvailabilityBin, limit: number) => {
    const amount = Math.min(remaining, limit - (taken.get(bin) ?? 0))
    if (amount <= 0) return
    taken.set(bin, (taken.get(bin) ?? 0) + amount)
    remaining -= amount
  }
  if (chosen) take(chosen, toThousandths(chosen.available))
  for (const bin of bins) take(bin, toThousandths(bin.planned))
  for (const bin of bins) take(bin, toThousandths(bin.available))
  return [...taken].map(([bin, amount]) => ({ bin, quantity: amount / 1000 }))
}

/** What the line shows without a typed quantity: everything the server suggests to take. */
export function getPlannedQuantity(bins: readonly WorkshopPickAvailabilityBin[]): number {
  return bins.reduce((sum, bin) => sum + toThousandths(bin.planned), 0) / 1000
}

/**
 * Names the source bins of the lines with a chosen bin, one item per bin. What no bin covers stays on the chosen
 * one, so the server rejects it instead of taking it from somewhere else unseen.
 */
export function applyPickBins(
  items: readonly PickItem[],
  availability: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
  chosen: Readonly<Record<string, string>>,
): PickItem[] {
  return items.flatMap((item) => {
    const bins = availability.get(item.workshopTaskLineItemId)?.bins ?? []
    const bin = findChosenBin(bins, chosen[item.workshopTaskLineItemId])
    if (!bin) return [item]
    const shares = splitPickBins(bins, item.quantity, bin.id)
    const rest = toThousandths(item.quantity) - shares.reduce((sum, share) => sum + toThousandths(share.quantity), 0)
    const byBin = new Map(shares.map((share) => [share.bin.id, toThousandths(share.quantity)]))
    if (rest > 0) byBin.set(bin.id, (byBin.get(bin.id) ?? 0) + rest)
    return [...byBin].map(([sourceLocationId, amount]) => ({ ...item, quantity: amount / 1000, sourceLocationId }))
  })
}
