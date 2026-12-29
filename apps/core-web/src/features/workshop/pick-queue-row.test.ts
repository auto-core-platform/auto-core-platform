import { beforeAll, describe, expect, it } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { pickListRow } from '@/test/pick-list-row'
import { toPickQueueRow } from './pick-queue-row'

describe('toPickQueueRow (AUT-4116)', () => {
  beforeAll(async () => {
    await changeUiLanguage('de')
  })

  it('falls back to empty texts for a missing plate and mechanic', () => {
    const row = toPickQueueRow(pickListRow({ vehicle: { make: 'VW', model: 'Golf', year: 2019, plate: null } }))
    expect(row).toMatchObject({ plate: '', mechanic: '', vehicle: '2019 VW Golf', stage: null, boxToReturn: false })
  })

  it('names an order without a customer as dealer stock', () => {
    expect(toPickQueueRow(pickListRow({ customer_name: null })).customer).toBe('Händlerbestand')
  })

  it('takes the counters, stage and box state the API computed', () => {
    const staging = { done: 1, total: 2, started: 0, state: 'partial' } as const
    const row = toPickQueueRow(
      pickListRow({ staging, progress: { open: 1, total: 2 }, pick_stage: 'RETURN', box_to_return: true }),
    )
    expect(row).toMatchObject({ stagingProgress: staging, pickProgress: { open: 1, total: 2 }, stage: 'RETURN', boxToReturn: true })
  })
})
