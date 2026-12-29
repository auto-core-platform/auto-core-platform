import { describe, expect, it } from 'vitest'
import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import { applyPickBins, splitPickBins } from './pick-bins'

const bin = (id: string, planned: string, available: string) => ({
  id,
  code: id,
  name: id,
  parentName: null,
  planned,
  available,
})
const bins = [bin('b03', '1', '1'), bin('b12', '1', '1'), bin('b20', '0', '4')]
const view = (quantity: number, chosen?: string) =>
  splitPickBins(bins, quantity, chosen).map((share) => [share.bin.id, share.quantity])
const availability = new Map([['line-1', { bins } as unknown as WorkshopPickAvailabilityLine]])
const item = (quantity: number) => ({ workshopTaskLineItemId: 'line-1', quantity })

describe('pick bins (AUT-4086)', () => {
  it('follows the suggested bins, then the others', () => {
    expect(view(2)).toEqual([['b03', 1], ['b12', 1]])
    expect(view(1)).toEqual([['b03', 1]])
    expect(view(3)).toEqual([['b03', 1], ['b12', 1], ['b20', 1]])
  })

  it('takes as much as possible from the chosen bin', () => {
    expect(view(2, 'b20')).toEqual([['b20', 2]])
    expect(view(2, 'b12')).toEqual([['b12', 1], ['b03', 1]])
  })

  it('names no bin without a choice or for a bin the line no longer offers', () => {
    expect(applyPickBins([item(2)], availability, {})).toEqual([item(2)])
    expect(applyPickBins([item(2)], availability, { 'line-1': 'gone' })).toEqual([item(2)])
  })

  it('sends one item per bin once a bin is chosen', () => {
    expect(applyPickBins([item(2)], availability, { 'line-1': 'b12' })).toEqual([
      { ...item(1), sourceLocationId: 'b12' },
      { ...item(1), sourceLocationId: 'b03' },
    ])
  })

  it('leaves what no bin covers on the chosen one, so the server rejects it', () => {
    expect(applyPickBins([item(8)], availability, { 'line-1': 'b20' })).toEqual([
      { ...item(6), sourceLocationId: 'b20' },
      { ...item(1), sourceLocationId: 'b03' },
      { ...item(1), sourceLocationId: 'b12' },
    ])
  })
})
