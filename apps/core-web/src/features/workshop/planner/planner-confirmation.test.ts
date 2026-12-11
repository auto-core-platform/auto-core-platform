import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { plannerConfirmationContact, sendPlannerConfirmation } from './planner-confirmation'

const send = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop-appointment-confirmation', () => ({ sendWorkshopAppointmentConfirmation: send }))

const vehicle = (customer: Record<string, unknown> | null) => ({ id: 'v1', customer }) as unknown as PlannerSearchVehicle

describe('plannerConfirmationContact', () => {
  it('is eligible with a confirmed address', () => {
    expect(plannerConfirmationContact(vehicle({ email: ' a@b.at ', contact_email_ok: true }))).toEqual({
      eligible: true,
      email: 'a@b.at',
    })
  })

  it.each([
    ['noCustomer', null],
    ['noEmail', { email: ' ', contact_email_ok: true }],
    ['emailNotConfirmed', { email: 'a@b.at', contact_email_ok: false }],
  ])('is not eligible: %s', (reason, customer) => {
    expect(plannerConfirmationContact(vehicle(customer))).toEqual({ eligible: false, reason })
  })

  it('is not eligible without a vehicle', () => {
    expect(plannerConfirmationContact(null)).toEqual({ eligible: false, reason: 'noCustomer' })
  })
})

describe('sendPlannerConfirmation', () => {
  beforeEach(() => send.mockReset())

  it.each([
    ['queued', { status: 'QUEUED', skip_reason: null }],
    ['consentBlocked', { status: 'SKIPPED', skip_reason: 'CONSENT_BLOCKED' }],
    ['notSent', { status: 'SKIPPED', skip_reason: 'EMAIL_MISSING' }],
  ])('reports %s', async (outcome, response) => {
    send.mockResolvedValueOnce(response)
    await expect(sendPlannerConfirmation('o1')).resolves.toBe(outcome)
  })

  it('reports notSent when the request fails', async () => {
    send.mockRejectedValueOnce(new Error('boom'))
    await expect(sendPlannerConfirmation('o1')).resolves.toBe('notSent')
  })
})
