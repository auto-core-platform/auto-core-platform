import { describe, expect, it } from 'vitest'
import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import {
  canTakeFromStock,
  formatPickLocation,
  getPickLineReason,
  getPickableQuantity,
  splitOrderedQuantity,
  sortLinesByLocation,
} from './pick-availability'

const entry = (overrides: Partial<WorkshopPickAvailabilityLine> = {}): WorkshopPickAvailabilityLine => ({
  workshopTaskLineItemId: 'l1',
  remaining: '2',
  shortage: '0',
  reserved: '0',
  available: '0',
  ordered: '0',
  releasable: '0',
  requested: '0',
  purchaseOrder: null,
  location: null,
  ...overrides,
})

describe('getPickLineReason', () => {
  it('is null when the line is covered or unknown', () => {
    expect(getPickLineReason(undefined)).toBeNull()
    expect(getPickLineReason(entry())).toBeNull()
  })
  it('names no stock when nothing is reserved or free', () => {
    expect(getPickLineReason(entry({ shortage: '2' }))).toBe('noStock')
  })
  it('names partial stock when some quantity exists', () => {
    expect(getPickLineReason(entry({ shortage: '1', available: '1' }))).toBe('partialStock')
    expect(getPickLineReason(entry({ shortage: '1', reserved: '1' }))).toBe('partialStock')
  })
})

describe('formatPickLocation', () => {
  it('joins warehouse and bin, falls back to the bin name, null without bin', () => {
    expect(formatPickLocation({ id: 'a', code: 'A', name: 'Fach 01', parentName: 'Regal A' })).toBe('Regal A · Fach 01')
    expect(formatPickLocation({ id: 'a', code: 'A', name: 'Fach 01', parentName: null })).toBe('Fach 01')
    expect(formatPickLocation(null)).toBeNull()
  })
})

describe('sortLinesByLocation', () => {
  it('orders by bin with numeric awareness and puts lines without bin last', () => {
    const loc = (name: string) => ({ id: name, code: name, name, parentName: null })
    const availability = new Map([
      ['l1', entry({ workshopTaskLineItemId: 'l1', location: loc('Fach 10') })],
      ['l2', entry({ workshopTaskLineItemId: 'l2', location: null })],
      ['l3', entry({ workshopTaskLineItemId: 'l3', location: loc('Fach 2') })],
    ])
    const lines = [{ workshopTaskLineItemId: 'l1' }, { workshopTaskLineItemId: 'l2' }, { workshopTaskLineItemId: 'l3' }]
    expect(sortLinesByLocation(lines, availability).map((l) => l.workshopTaskLineItemId)).toEqual(['l3', 'l1', 'l2'])
    expect(lines.map((l) => l.workshopTaskLineItemId)).toEqual(['l1', 'l2', 'l3'])
  })
})

describe('getPickableQuantity', () => {
  it('keeps the open quantity without availability data or Fehlmenge', () => {
    expect(getPickableQuantity(39, undefined)).toBe(39)
    expect(getPickableQuantity(2, entry({ remaining: '2', shortage: '0' }))).toBe(2)
  })
  it('caps at remaining minus Fehlmenge', () => {
    expect(getPickableQuantity(39, entry({ remaining: '39', shortage: '1' }))).toBe(38)
    expect(getPickableQuantity(1, entry({ remaining: '1', shortage: '1' }))).toBe(0)
    expect(getPickableQuantity(1, entry({ remaining: '3', shortage: '5' }))).toBe(0)
  })
})

describe('ordered quantity (AUT-2762)', () => {
  it('prefills nothing for a fully ordered line, with or without free stock', () => {
    expect(getPickableQuantity(4, entry({ remaining: '4', ordered: '4', available: '20' }))).toBe(0)
    expect(getPickableQuantity(4, entry({ remaining: '4', ordered: '4', available: '0' }))).toBe(0)
  })
  it('keeps the part that is not ordered', () => {
    expect(getPickableQuantity(4, entry({ remaining: '4', ordered: '2', available: '20' }))).toBe(2)
  })
  it('offers "Aus Lager nehmen" only for an ordered line with free stock', () => {
    expect(canTakeFromStock(undefined)).toBe(false)
    expect(canTakeFromStock(entry({ ordered: '0', available: '20' }))).toBe(false)
    expect(canTakeFromStock(entry({ ordered: '4', releasable: '4', available: '0' }))).toBe(false)
    expect(canTakeFromStock(entry({ ordered: '4', releasable: '0', available: '20' }))).toBe(false)
    expect(canTakeFromStock(entry({ ordered: '4', releasable: '4', available: '20' }))).toBe(true)
  })
})

describe('splitOrderedQuantity (AUT-4112)', () => {
  it('keeps a bare requisition out of the ordered quantity', () => {
    expect(splitOrderedQuantity(entry({ ordered: '1', requested: '1' }))).toEqual({ requested: 1, onOrder: 0 })
    expect(splitOrderedQuantity(entry({ ordered: '1.3', requested: '0.1' }))).toEqual({ requested: 0.1, onOrder: 1.2 })
    expect(splitOrderedQuantity(undefined)).toEqual({ requested: 0, onOrder: 0 })
  })
})
