import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import { staleStateMessage } from './clock-stale-state'

const t = ((key: string, values: Record<string, string>) =>
  `${key}|${values.name}|${values.state}|${values.time ?? ''}`) as unknown as TFunction<'hr'>

const conflict = (extra: Record<string, unknown> = {}) => ({
  status: 409,
  data: {
    code: 'HR_ATTENDANCE_INVALID_TRANSITION',
    employeeName: 'Sabine Kern',
    currentState: 'CLOCKED_IN',
    since: '2026-12-08T06:12:00.000Z',
    ...extra,
  },
})

describe('staleStateMessage', () => {
  it('names person, state and local time of the conflicting state', () => {
    expect(staleStateMessage(t, conflict(), 'Europe/Vienna')).toMatch(
      /^clock\.toast\.staleStateSince\|Sabine Kern\|.+\|07:12$/,
    )
  })

  it('omits the time when the server sent none', () => {
    expect(staleStateMessage(t, conflict({ since: '' }), 'Europe/Vienna')).toMatch(
      /^clock\.toast\.staleState\|Sabine Kern\|.+\|$/,
    )
  })

  it('returns null for other errors and incomplete bodies', () => {
    expect(staleStateMessage(t, { status: 500, data: { code: 'HTTP_500' } }, 'UTC')).toBeNull()
    expect(staleStateMessage(t, conflict({ currentState: undefined }), 'UTC')).toBeNull()
  })
})
