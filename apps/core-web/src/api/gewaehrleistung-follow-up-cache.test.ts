import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { FollowUpEntry } from './follow-up'
import { applyFollowUpToCachedLists, standIncludesEntry } from './gewaehrleistung-follow-up-cache'
import { vehicleGewaehrleistungKeys } from './vehicle-stock'

const entry = (status: FollowUpEntry['status']): FollowUpEntry => ({
  id: 'fu-1',
  outcome: status === 'DONE' ? 'APPOINTMENT_BOOKED' : 'NO_ANSWER',
  status,
  note: null,
  follow_up_on: null,
  actor_name: 'Eva Berger',
  created_at: '2026-12-09T09:00:00.000Z',
  is_current: true,
})

const rows = () => [
  { id: 'sale-1', follow_up: null },
  { id: 'sale-2', follow_up: null },
]

describe('standIncludesEntry', () => {
  it('matches the stand filter of the list', () => {
    expect(standIncludesEntry('ACTIVE', 'IN_PROGRESS')).toBe(true)
    expect(standIncludesEntry('ACTIVE', 'DONE')).toBe(false)
    expect(standIncludesEntry('OPEN', 'IN_PROGRESS')).toBe(false)
    expect(standIncludesEntry('IN_PROGRESS', 'IN_PROGRESS')).toBe(true)
    expect(standIncludesEntry('DONE', 'IN_PROGRESS')).toBe(false)
    expect(standIncludesEntry('ALL', 'DONE')).toBe(true)
  })
})

describe('applyFollowUpToCachedLists', () => {
  it('patches the row in the cursor list and the unpaged list, and drops it where its stand no longer fits', () => {
    const client = new QueryClient()
    const cursorKey = vehicleGewaehrleistungKeys.cursorList({ endsWithinDays: '30', followUpStand: 'ACTIVE' })
    const openKey = vehicleGewaehrleistungKeys.cursorList({ endsWithinDays: '30', followUpStand: 'OPEN' })
    client.setQueryData(cursorKey, { pages: [{ data: rows(), meta: {} }], pageParams: [undefined] })
    client.setQueryData(openKey, { pages: [{ data: rows(), meta: {} }], pageParams: [undefined] })
    client.setQueryData(vehicleGewaehrleistungKeys.due(30, 'ALL'), { data: rows(), meta: { total: 2 } })

    applyFollowUpToCachedLists(client, 'sale-1', entry('IN_PROGRESS'))

    const active = client.getQueryData<{ pages: { data: { id: string; follow_up: unknown }[] }[] }>(cursorKey)
    expect(active?.pages[0].data.find((row) => row.id === 'sale-1')?.follow_up).toMatchObject({ outcome: 'NO_ANSWER' })
    const open = client.getQueryData<{ pages: { data: { id: string }[] }[] }>(openKey)
    expect(open?.pages[0].data.map((row) => row.id)).toEqual(['sale-2'])
    const all = client.getQueryData<{ data: { id: string; follow_up: unknown }[] }>(vehicleGewaehrleistungKeys.due(30, 'ALL'))
    expect(all?.data.find((row) => row.id === 'sale-1')?.follow_up).toMatchObject({ status: 'IN_PROGRESS' })
  })

  it('removes a finished case from the active list', () => {
    const client = new QueryClient()
    const key = vehicleGewaehrleistungKeys.due(30, 'ACTIVE')
    client.setQueryData(key, { data: rows(), meta: { total: 2 } })
    applyFollowUpToCachedLists(client, 'sale-2', entry('DONE'))
    expect(client.getQueryData<{ data: { id: string }[] }>(key)?.data.map((row) => row.id)).toEqual(['sale-1'])
  })

  it('leaves the capped count cache untouched', () => {
    const client = new QueryClient()
    const key = vehicleGewaehrleistungKeys.cappedCount({ endsWithinDays: '30' })
    client.setQueryData(key, { count: 2, isCapped: false })
    applyFollowUpToCachedLists(client, 'sale-1', entry('DONE'))
    expect(client.getQueryData(key)).toEqual({ count: 2, isCapped: false })
  })
})
