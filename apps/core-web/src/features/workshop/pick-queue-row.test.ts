import { describe, expect, it } from 'vitest'
import { toPickQueueRow } from './pick-queue-row'

const order = {
  id: 'wo-1',
  order_number: null,
  status: 'CANCELLED',
  customer: { type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster', company_name: null },
  vehicle: { make: 'VW', model: 'Golf', plate: null },
  mechanic_name: null,
  parts: [],
} as unknown as Parameters<typeof toPickQueueRow>[0]

describe('toPickQueueRow', () => {
  it('falls back to the id and empty texts, and marks a cancelled order', () => {
    expect(toPickQueueRow(order)).toMatchObject({
      orderNo: 'wo-1',
      plate: '',
      mechanic: '',
      stage: null,
      stagingLocationId: null,
      boxToReturn: true,
    })
  })

  it.each(['COMPLETED', 'INVOICED'])('marks the box of a stopped %s order as to be returned (AUT-3202)', (status) => {
    const stopped = { ...order, status, aborted_at: '2026-01-01T00:00:00Z' }
    expect(toPickQueueRow(stopped as typeof order)).toMatchObject({ boxToReturn: true })
  })

  it('keeps the order number and pick stage', () => {
    const planned = { ...order, order_number: 'WA-7', status: 'SCHEDULED', pick_stage: 'PLANNED' }
    expect(toPickQueueRow(planned as typeof order)).toMatchObject({
      orderNo: 'WA-7',
      stage: 'PLANNED',
      boxToReturn: false,
    })
  })
})
