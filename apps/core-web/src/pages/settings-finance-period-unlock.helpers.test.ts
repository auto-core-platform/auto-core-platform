import { describe, expect, it } from 'vitest'

import {
  defaultNewLockDate,
  latestNewLockDate,
  reopenedMonths,
  unlockBlockedKey,
} from './settings-finance-period-unlock.helpers'

const draft = { newLockDate: '2026-10-31', removeLock: false, reason: 'Tippfehler' }

describe('period unlock helpers (AUT-2921)', () => {
  it('suggests the end of the previous month and caps at the day before the lock', () => {
    expect(defaultNewLockDate('2026-11-30')).toBe('2026-10-31')
    expect(defaultNewLockDate('2026-03-15')).toBe('2026-02-28')
    expect(latestNewLockDate('2026-11-01')).toBe('2026-10-31')
  })

  it('names the months that open again', () => {
    expect(reopenedMonths('2026-11-30', '2026-10-31', 'de')).toBe('November 2026')
    expect(reopenedMonths('2026-11-30', '2025-12-15', 'de')).toBe('Dezember 2025 – November 2026')
    expect(reopenedMonths('2026-11-30', '2026-10-31', 'en')).toBe('November 2026')
  })

  it('says why unlocking is not possible yet', () => {
    expect(unlockBlockedKey(draft, '2026-11-30', 'done')).toBeNull()
    expect(unlockBlockedKey({ ...draft, newLockDate: '' }, '2026-11-30', 'done')).toBe('needDate')
    expect(unlockBlockedKey({ ...draft, newLockDate: '2026-11-30' }, '2026-11-30', 'done')).toBe('needDate')
    expect(unlockBlockedKey({ ...draft, newLockDate: '', removeLock: true }, '2026-11-30', 'done')).toBeNull()
    expect(unlockBlockedKey({ ...draft, reason: '  ' }, '2026-11-30', 'done')).toBe('needReason')
    expect(unlockBlockedKey(draft, '2026-11-30', 'checking')).toBe('loading')
    expect(unlockBlockedKey(draft, '2026-11-30', 'failed')).toBe('needCheck')
  })
})
