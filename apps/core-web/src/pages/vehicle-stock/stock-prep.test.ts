import { describe, expect, it } from 'vitest'
import { buildStockPrepPayload, isStockPrepFormValid, type StockPrepForm } from './stock-prep'

const now = new Date(2026, 11, 9, 10, 0, 0)
const form = (over: Partial<StockPrepForm> = {}): StockPrepForm => ({
  scopes: ['prep'],
  budget: '',
  dueDate: '',
  note: '',
  ...over,
})
const note = (budget: string) => `Budget: ${budget}`

describe('stock prep form (AUT-1704)', () => {
  it('needs at least one scope', () => {
    expect(isStockPrepFormValid(form({ scopes: [] }), now)).toBe(false)
    expect(isStockPrepFormValid(form(), now)).toBe(true)
  })

  it('rejects a negative budget and a due date in the past, accepts today', () => {
    expect(isStockPrepFormValid(form({ budget: '-5' }), now)).toBe(false)
    expect(isStockPrepFormValid(form({ dueDate: '2026-12-08' }), now)).toBe(false)
    expect(isStockPrepFormValid(form({ dueDate: '2026-12-09' }), now)).toBe(true)
  })

  it('never sends a fuel level and uses the vehicle mileage', () => {
    const payload = buildStockPrepPayload({ id: 'v1', mileage: 21800 }, form(), now, note)
    expect(payload).toEqual({ vehicleId: 'v1', purpose: 'STOCK_PREP', odometer: 21800 })
    expect('fuelLevel' in payload).toBe(false)
  })

  it('turns the due date into the promised end of the window and puts budget and note into the notes', () => {
    const payload = buildStockPrepPayload(
      { id: 'v1', mileage: null },
      form({ dueDate: '2026-12-12', budget: '500', note: 'Politur' }),
      now,
      note,
    )
    expect(payload.scheduledStartAt).toBe(now.toISOString())
    expect(payload.scheduledEndAt).toBe(new Date(2026, 11, 12, 23, 59).toISOString())
    expect(payload.notes).toBe('Budget: 500\nPolitur')
    expect(payload.odometer).toBe(0)
  })
})
