import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useIntakePickerl } from './use-intake-pickerl'

const state = vi.hoisted(() => ({ ruleId: 'de-hu-au' }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: { pickerl57a: true } } }),
}))
vi.mock('@/api/vehicles', () => ({
  useVehicle: () => ({ data: { id: 'v1', pickerl_due: { due_month: '2020-06', status: 'OVERDUE', rule_id: state.ruleId } } }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})

const notice = () =>
  renderHook(() => useIntakePickerl({ tab: 'existing', pickerlMode: false, vehicle: { id: 'v1' } })).result.current

describe('useIntakePickerl with a German HU/AU date (AUT-4309)', () => {
  afterEach(() => cleanup())

  it('WHEN the due date is HU/AU THEN no §57a task is offered or sent', () => {
    state.ruleId = 'de-hu-au'

    expect(notice().notice.month).toBeNull()
    expect(notice().payload).toEqual({})
  })

  it('WHEN the due date is §57a THEN the offer stays', () => {
    state.ruleId = 'm1-legacy-pre-2027'

    expect(notice().notice.month).toBe('06/2020')
  })
})
