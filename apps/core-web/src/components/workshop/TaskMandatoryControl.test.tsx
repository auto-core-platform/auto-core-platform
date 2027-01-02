import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkshopTask } from '@/api/types'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { TaskMandatoryControl } from './TaskMandatoryControl'

const mutateAsync = vi.fn()
const access = vi.hoisted(() => ({ allowed: true, split: true }))

vi.mock('@/api/workshop', () => ({ useUpdateWorkshopTask: () => ({ mutateAsync, isPending: false }) }))
vi.mock('@/api/useFinance', () => ({ useFinanceSettings: () => ({ data: { split_invoicing_enabled: access.split } }) }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => null }))
vi.mock('@/features/actions/action-role-predicates', () => ({ canManageWorkshopTasks: () => access.allowed }))

const task = { id: 't1', title: 'Bremsen', is_mandatory: false, customer_declined_at: null } as WorkshopTask

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

beforeEach(() => {
  mutateAsync.mockReset().mockResolvedValue(undefined)
  access.allowed = true
  access.split = true
})

afterEach(cleanup)

const renderControl = (overrides: Partial<WorkshopTask> = {}, readOnly = false) =>
  render(<TaskMandatoryControl workshopOrderId='o1' task={{ ...task, ...overrides }} readOnly={readOnly} />)

describe('TaskMandatoryControl (AUT-3886)', () => {
  it('saves the task as required', () => {
    renderControl()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pflicht: Kunde kann nicht abwählen' }))
    expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'o1', taskId: 't1', isMandatory: true })
  })

  it('is locked on a locked order', () => {
    renderControl({}, true)
    expect(screen.getByRole('checkbox')).toHaveProperty('disabled', true)
  })

  it('renders nothing without the right to change tasks', () => {
    access.allowed = false
    renderControl()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it.each([
    ['the work is done', { status: 'DONE' }],
    ['the warranty pays', { cost_bearer: 'WARRANTY' }],
  ] as const)('is left out when %s', (_name, overrides) => {
    renderControl(overrides as Partial<WorkshopTask>)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('stays when split invoicing is off, because then the customer pays', () => {
    access.split = false
    renderControl({ cost_bearer: 'WARRANTY' })
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
  })

  it('shows when the customer declined the task instead of the switch', () => {
    renderControl({ customer_declined_at: new Date().toISOString() })
    expect(screen.getByTestId('task-declined-t1').textContent).toContain('Vom Kunden abgelehnt am')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
