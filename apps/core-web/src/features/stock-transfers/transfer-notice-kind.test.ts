import { describe, expect, it } from 'vitest'
import { transferNoticeFor } from './transfer-notice-kind'

const vie = 'site-vie'
const gra = 'site-gra'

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
