import { describe, expect, it } from 'vitest'
import { countOpenTransferSteps, transferNoticeFor } from './open-steps'

const vie = 'site-vie'
const gra = 'site-gra'

describe('countOpenTransferSteps', () => {
  const list = [
    { status: 'REQUESTED', fromSiteId: vie, toSiteId: gra },
    { status: 'APPROVED', fromSiteId: vie, toSiteId: gra },
    { status: 'SHIPPED', fromSiteId: vie, toSiteId: gra },
    { status: 'COMPLETED', fromSiteId: vie, toSiteId: gra },
    { status: 'REJECTED', fromSiteId: vie, toSiteId: gra },
  ] as const

  it('counts approve/ship steps at the source site', () => {
    expect(countOpenTransferSteps(list, vie)).toBe(2)
  })

  it('counts receive steps at the destination site', () => {
    expect(countOpenTransferSteps(list, gra)).toBe(1)
  })

  it('is zero for empty, missing or unknown data', () => {
    expect(countOpenTransferSteps([], vie)).toBe(0)
    expect(countOpenTransferSteps(undefined, vie)).toBe(0)
    expect(countOpenTransferSteps(list, null)).toBe(0)
    expect(countOpenTransferSteps(list, 'other')).toBe(0)
  })
})

describe('transferNoticeFor', () => {
  const base = { transferNumber: 'TR-2026-0001', fromSiteId: vie, toSiteId: gra }

  it('tells the source site about a new request', () => {
    expect(transferNoticeFor('CREATED', { ...base, status: 'REQUESTED' }, vie)?.kind).toBe('requested')
    expect(transferNoticeFor('CREATED', { ...base, status: 'REQUESTED' }, gra)).toBeNull()
  })

  it('tells the requesting site about approval, rejection with reason and shipment', () => {
    expect(transferNoticeFor('UPDATED', { ...base, status: 'APPROVED' }, gra)?.kind).toBe('approved')
    expect(transferNoticeFor('UPDATED', { ...base, status: 'SHIPPED' }, gra)?.kind).toBe('shipped')
    expect(transferNoticeFor('UPDATED', { ...base, status: 'REJECTED', rejectReason: 'Leer' }, gra)).toEqual({
      kind: 'rejected',
      transferNumber: 'TR-2026-0001',
      reason: 'Leer',
    })
  })

  it('stays silent for other steps, other sites and malformed payloads', () => {
    expect(transferNoticeFor('UPDATED', { ...base, status: 'COMPLETED' }, gra)).toBeNull()
    expect(transferNoticeFor('UPDATED', { ...base, status: 'SHIPPED' }, vie)).toBeNull()
    expect(transferNoticeFor('UPDATED', { status: 'SHIPPED' }, gra)).toBeNull()
    expect(transferNoticeFor('UPDATED', { ...base, status: 'SHIPPED' }, null)).toBeNull()
  })
})
