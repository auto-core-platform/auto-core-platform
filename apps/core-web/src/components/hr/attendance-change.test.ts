import { beforeAll, describe, expect, it } from 'vitest'

import type { AttendanceEvent } from '@/api/hr'
import { i18n, ensureNamespaceLoaded } from '@/lib/i18n'

import { describeAttendanceChange } from './attendance-change'

const ZONE = 'Europe/Vienna'

function event(change: AttendanceEvent['change'], overrides: Partial<AttendanceEvent> = {}): AttendanceEvent {
  return {
    id: 'e1',
    employeeId: 'emp',
    type: 'CLOCK_OUT',
    source: 'CORRECTION',
    occurredAt: '2026-12-18T16:00:00.000Z',
    note: null,
    createdAt: '2026-12-19T15:05:00.000Z',
    correctsEventId: 'e0',
    voided: false,
    voidReason: null,
    voidedAt: null,
    needsReview: false,
    change,
    ...overrides,
  }
}

const changed = {
  kind: 'CHANGED' as const,
  byName: 'Anna Berger',
  at: '2026-12-19T15:05:00.000Z',
  previousAt: '2026-12-18T22:59:00.000Z',
  previousType: 'CLOCK_OUT' as const,
  reason: 'vergessen',
}

describe('describeAttendanceChange (AUT-3008)', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('hr')
    await i18n.changeLanguage('de')
  })
  const t = i18n.getFixedT(null, 'hr')

  it('names person, time of change and old value in tenant time', () => {
    expect(describeAttendanceChange(event(changed), ZONE, t)).toBe('Geändert von Anna Berger, 19.12.2026, 16:05, vorher 23:59')
  })

  it('adds the old date and the old type only when they differ', () => {
    const text = describeAttendanceChange(
      event({ ...changed, previousAt: '2026-12-17T11:00:00.000Z', previousType: 'PAUSE' }),
      ZONE,
      t,
    )
    expect(text).toContain('vorher Pause 17.12.2026, 12:00')
  })

  it('works without a known person and without an old value', () => {
    const text = describeAttendanceChange(
      event({ ...changed, kind: 'CANCELLED', byName: null, previousAt: null, previousType: null }),
      ZONE,
      t,
    )
    expect(text).toBe('Storniert, 19.12.2026, 16:05')
  })

  it('is empty for an untouched punch', () => {
    expect(describeAttendanceChange(event(null), ZONE, t)).toBeNull()
  })
})
