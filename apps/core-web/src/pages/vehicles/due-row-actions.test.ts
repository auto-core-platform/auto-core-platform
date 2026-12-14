import { describe, expect, it } from 'vitest'
import { buildDueAppointmentHref } from './due-row-actions'

describe('buildDueAppointmentHref', () => {
  it('opens the planner create sheet with vehicle and reason', () => {
    const url = new URL(buildDueAppointmentHref('veh-1', 'Check A&B'), 'http://x')
    expect(url.pathname).toBe('/workshop/planner')
    expect(url.searchParams.get('action')).toBe('create')
    expect(url.searchParams.get('vehicleId')).toBe('veh-1')
    expect(url.searchParams.get('reason')).toBe('Check A&B')
  })
})
