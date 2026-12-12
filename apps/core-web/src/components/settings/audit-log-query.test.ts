import { describe, expect, it } from 'vitest'
import {
  auditEntityTypeOptions,
  auditPresetRange,
  auditRangeToIso,
  buildAuditLogQuery,
  readAuditFilters,
  withAuditFilter,
} from './audit-log-query'

const VIENNA = 'Europe/Vienna'

describe('audit log query helpers', () => {
  it('reads known filters from the URL filters and drops an unknown action', () => {
    expect(
      readAuditFilters([
        { field: 'action', value: 'DELETE' },
        { field: 'actor', value: 'user-1' },
        { field: 'from', value: '2026-11-03' },
      ]),
    ).toEqual({ action: 'DELETE', entityType: '', entityId: '', actor: 'user-1', from: '2026-11-03', to: '' })
    expect(readAuditFilters([{ field: 'action', value: 'DROP' }]).action).toBe('')
  })

  it('sets and clears one filter without touching the others', () => {
    const set = withAuditFilter([{ id: 'actor', value: 'u1' }], 'action', 'UPDATE')
    expect(set).toEqual([
      { id: 'actor', value: 'u1' },
      { id: 'action', value: 'UPDATE' },
    ])
    expect(withAuditFilter(set, 'actor', '')).toEqual([{ id: 'action', value: 'UPDATE' }])
  })

  it('builds the quick ranges in the workshop calendar (injected clock)', () => {
    // 23:30 UTC on 15 Nov is already 16 Nov in Vienna.
    const now = new Date('2026-11-15T23:30:00.000Z')
    expect(auditPresetRange('today', now, VIENNA)).toEqual({ from: '2026-11-16', to: '2026-11-16' })
    expect(auditPresetRange('week', now, VIENNA)).toEqual({ from: '2026-11-10', to: '2026-11-16' })
    expect(auditPresetRange('month', now, VIENNA)).toEqual({ from: '2026-11-01', to: '2026-11-16' })
  })

  it('turns whole local days into an inclusive UTC range', () => {
    expect(auditRangeToIso('2026-11-03', '2026-11-03', VIENNA)).toEqual({
      startDate: '2026-11-02T23:00:00.000Z',
      endDate: '2026-11-03T22:59:59.999Z',
    })
    expect(auditRangeToIso('', '', VIENNA)).toEqual({ startDate: undefined, endDate: undefined })
  })

  it('sends page, size, search, sort and filters to the server', () => {
    const query = buildAuditLogQuery(
      { page: 3, pageSize: 20, search: ' RE-2026-0007 ', sortField: 'entityId', sortDirection: 'asc', filters: [] },
      { action: 'UPDATE', entityType: ' Invoice ', entityId: '', actor: 'user-1', from: '2026-11-03', to: '' },
      VIENNA,
    )
    expect(query).toEqual({
      page: 3,
      limit: 20,
      search: 'RE-2026-0007',
      sortField: 'entityId',
      sortDirection: 'asc',
      action: 'UPDATE',
      entityType: 'Invoice',
      entityId: undefined,
      actorUserId: 'user-1',
      startDate: '2026-11-02T23:00:00.000Z',
      endDate: undefined,
    })
  })

  it('ignores a sort column the server does not know', () => {
    const query = buildAuditLogQuery(
      { page: 1, pageSize: 20, sortField: 'actor', sortDirection: 'desc', filters: [] },
      readAuditFilters([]),
      VIENNA,
    )
    expect(query.sortField).toBeUndefined()
    expect(query.sortDirection).toBeUndefined()
  })

  it('keeps a deep-linked entity type selectable although nothing was logged for it yet', () => {
    expect(auditEntityTypeOptions(['Customer'], 'ImportJob')).toEqual(['Customer', 'ImportJob'])
    expect(auditEntityTypeOptions(['Customer'], 'Customer')).toEqual(['Customer'])
    expect(auditEntityTypeOptions(['Customer'], '')).toEqual(['Customer'])
  })
})
