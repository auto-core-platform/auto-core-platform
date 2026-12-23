import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'
import type { AgentSupervisionTriageItem } from '@/api/agent-supervision-triage'
import { triageAgeText, triageOpenLabel } from './triage-hint'

const t = vi.fn((key: string, options?: { count?: number }) =>
  options?.count === undefined ? key : `${key}:${options.count}`,
) as unknown as TFunction<'agent'>

const now = new Date()
const daysAgo = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12).toISOString()
const hint = (reason: string, dueAt: string | null, kind = 'OVERDUE_LOANER') =>
  ({ kind, reason, due_at: dueAt }) as AgentSupervisionTriageItem

describe('triage hint texts', () => {
  it('counts calendar days for overdue and not-picked-up loaners', () => {
    expect(triageAgeText(t, hint('LOANER_RETURN_OVERDUE', daysAgo(1)), now)).toBe('approvals.age.overdue:1')
    expect(triageAgeText(t, hint('LOANER_NOT_PICKED_UP', daysAgo(3)), now)).toBe('approvals.age.notPickedUp:3')
    expect(triageAgeText(t, hint('LOANER_RETURN_OVERDUE', daysAgo(0)), now)).toBe('approvals.age.overdueToday')
  })

  it('has no age for other hints or without a due date', () => {
    expect(triageAgeText(t, hint('X', daysAgo(1), 'CUSTOMER_WAITING'), now)).toBeNull()
    expect(triageAgeText(t, hint('LOANER_RETURN_OVERDUE', null), now)).toBeNull()
  })

  it('labels the button by what it opens', () => {
    expect(triageOpenLabel(t, 'LOANER_RETURN_OVERDUE')).toBe('approvals.openReturn')
    expect(triageOpenLabel(t, 'LOANER_NOT_PICKED_UP')).toBe('approvals.openReservation')
    expect(triageOpenLabel(t, 'CUSTOMER_ESTIMATE_APPROVED')).toBe('approvals.openRecord')
  })
})
