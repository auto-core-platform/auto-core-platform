import { describe, expect, it } from 'vitest'
import { parseCreatePrefillParams } from './free-slots'
import { buildPickerlPlanHref, parsePickerlPlanParams } from './planner-pickerl-plan'

const params = (href: string) => new URL(href, window.location.origin).searchParams

describe('§57a planner link (AUT-3662)', () => {
  it('opens the create dialog with vehicle, §57a reason and the way back to the list', () => {
    const href = buildPickerlPlanHref({ vehicleId: 'v-1', reason: '§57a-Begutachtung', returnTo: '/vehicles/pickerl-due?page=2' })

    expect(href.startsWith('/workshop/planner?')).toBe(true)
    expect(params(href).get('action')).toBe('create')
    expect(parseCreatePrefillParams(params(href))).toEqual({
      vehicleId: 'v-1',
      reportedProblem: '§57a-Begutachtung',
      pickerlPlan: { returnTo: '/vehicles/pickerl-due?page=2' },
    })
  })

  it('names the open order to schedule', () => {
    const href = buildPickerlPlanHref({ vehicleId: 'v-1', reason: 'x', returnTo: '/vehicles/pickerl-due', orderId: 'wo-1' })

    expect(parseCreatePrefillParams(params(href))?.orderId).toBe('wo-1')
  })

  it('keeps the way back for a HU/AU appointment without an order to plan (AUT-4309)', () => {
    const href = buildPickerlPlanHref({ vehicleId: 'v-1', reason: 'HU/AU', returnTo: '/vehicles/pickerl-due', orderId: 'wo-1', plain: true })

    expect(parseCreatePrefillParams(params(href))).toEqual({
      vehicleId: 'v-1',
      reportedProblem: 'HU/AU',
      pickerlPlan: { returnTo: '/vehicles/pickerl-due', plain: true },
    })
  })

  it('leaves other planner links alone', () => {
    expect(parsePickerlPlanParams(new URLSearchParams('vehicleId=v-1'))).toEqual({})
  })

  it('drops a return target outside the app', () => {
    expect(parsePickerlPlanParams(new URLSearchParams('appointment=pickerl&returnTo=//evil.example'))).toEqual({
      pickerlPlan: { returnTo: undefined },
    })
  })
})
