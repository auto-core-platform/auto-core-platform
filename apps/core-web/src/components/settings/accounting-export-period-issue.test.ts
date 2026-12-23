import { describe, expect, it } from 'vitest'

import { exportPeriodIssue, generateBlockReason } from './accounting-export-period-issue'

const NOW = new Date(2026, 11, 15, 12, 0, 0)

describe('exportPeriodIssue', () => {
  it('flags an end before the start', () => {
    expect(exportPeriodIssue('2026-01-31', '2026-01-01', NOW)).toBe('reversed')
  })

  it('flags an end in the future as not closed', () => {
    expect(exportPeriodIssue('2026-12-01', '2026-12-16', NOW)).toBe('notClosed')
  })

  it('accepts a closed period, today as the end and unfilled fields', () => {
    expect(exportPeriodIssue('2026-01-01', '2026-01-31', NOW)).toBeNull()
    expect(exportPeriodIssue('2026-12-01', '2026-12-15', NOW)).toBeNull()
    expect(exportPeriodIssue('', '', NOW)).toBeNull()
    expect(exportPeriodIssue('2026-01-01', '', NOW)).toBeNull()
  })
})

describe('generateBlockReason', () => {
  const base = { periodIssue: null, hasPreview: true, canGenerate: true, profileSaveBlocking: false }

  it('names the first reason, period before preview before profile before blockers', () => {
    expect(generateBlockReason({ ...base, periodIssue: 'reversed', hasPreview: false })).toBe('period')
    expect(generateBlockReason({ ...base, hasPreview: false })).toBe('previewFirst')
    expect(generateBlockReason({ ...base, profileSaveBlocking: true, canGenerate: false })).toBe('profileSaving')
    expect(generateBlockReason({ ...base, profileInvalid: true, canGenerate: false })).toBe('profileInvalid')
    expect(generateBlockReason({ ...base, canGenerate: false })).toBe('blocked')
  })

  it('has no reason while the action is enabled', () => {
    expect(generateBlockReason(base)).toBeNull()
  })
})
