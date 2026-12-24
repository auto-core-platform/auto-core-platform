import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { bookingRequestActionId, createBookingRequestActions, type BookingRequestsActionRecord } from './booking-request-actions'
import { ENTITY_ACTION_IDS, executeEntityAction, findEntityActionById } from './entity-action'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const actions = createBookingRequestActions(t)
const record: BookingRequestsActionRecord = { id: 'list', requests: [{ id: 'req-1', label: 'Erika', separateAllowed: true }] }
const empty: BookingRequestsActionRecord = { id: 'list', requests: [] }

describe('booking request registry actions', () => {
  it('offers accept, reschedule and reject to advisors and owners only', () => {
    for (const action of actions) {
      expect(action.isAllowed(accessForRole('OWNER'))).toBe(true)
      expect(action.isAllowed(accessForRole('SALES'))).toBe(true)
      expect(action.isAllowed(accessForRole('TECH'))).toBe(false)
    }
  })

  it('is enabled only while a request is open', () => {
    const decisions = actions.filter((action) => action.id !== ENTITY_ACTION_IDS.bookingRequestRetentionHold)
    expect(decisions.every((action) => action.isEnabled(record))).toBe(true)
    expect(actions.some((action) => action.isEnabled(empty))).toBe(false)
  })

  it.each([
    [ENTITY_ACTION_IDS.bookingRequestAccept, 'accept'],
    [ENTITY_ACTION_IDS.bookingRequestAcceptSeparate, 'acceptSeparate'],
    [ENTITY_ACTION_IDS.bookingRequestReschedule, 'reschedule'],
    [ENTITY_ACTION_IDS.bookingRequestReject, 'reject'],
  ] as const)('%s runs the page handler when on the page', (parentId, handler) => {
    const page = { accept: vi.fn(), acceptSeparate: vi.fn(), reschedule: vi.fn(), reject: vi.fn(), setRetentionHold: vi.fn() }
    const context = { navigate: vi.fn(), page }
    const child = findEntityActionById(actions, bookingRequestActionId(parentId, 'req-1'), record, context)
    expect(child).not.toBeNull()
    executeEntityAction(child!, record, context)
    expect(page[handler]).toHaveBeenCalledWith('req-1')
    expect(context.navigate).not.toHaveBeenCalled()
  })

  it('AUT-3782: WHEN a decided request is listed THEN Cmd+K sets or lifts its Sperrvermerk', () => {
    const decided: BookingRequestsActionRecord = {
      id: 'list',
      requests: [],
      decided: [{ id: 'req-2', label: 'Lena', hold: false }, { id: 'req-3', label: 'Max', hold: true }],
    }
    const page = { accept: vi.fn(), acceptSeparate: vi.fn(), reschedule: vi.fn(), reject: vi.fn(), setRetentionHold: vi.fn() }
    const context = { navigate: vi.fn(), page }
    for (const requestId of ['req-2', 'req-3']) {
      const id = bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestRetentionHold, requestId)
      executeEntityAction(findEntityActionById(actions, id, decided, context)!, decided, context)
    }
    expect(page.setRetentionHold.mock.calls).toEqual([['req-2', true], ['req-3', false]])

    const palette = { navigate: vi.fn() }
    const id = bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestRetentionHold, 'req-2')
    executeEntityAction(findEntityActionById(actions, id, decided, palette)!, decided, palette)
    expect(palette.navigate).toHaveBeenCalledWith(`/workshop/booking-requests?tab=done&action=${id}`)
  })

  it('offers a separate appointment only for requests that allow it (AUT-3776)', () => {
    const separate = actions.find((action) => action.id === ENTITY_ACTION_IDS.bookingRequestAcceptSeparate)!
    expect(separate.isEnabled({ id: 'list', requests: [{ id: 'req-2', label: 'Max' }] })).toBe(false)
    expect(separate.isEnabled(record)).toBe(true)
  })

  it('opens the request page with the action id from Cmd+K', () => {
    const context = { navigate: vi.fn() }
    const id = bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestAccept, 'req-1')
    executeEntityAction(findEntityActionById(actions, id, record, context)!, record, context)
    expect(context.navigate).toHaveBeenCalledWith(`/workshop/booking-requests?action=${id}`)
  })
})
