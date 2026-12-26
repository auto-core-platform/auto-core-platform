import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import type { WorkshopTask } from '@/api/types'
import { TaskRecallPayerNote } from './TaskRecallPayerNote'

const state = { split: false, missing: [] as string[] }

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data: { split_invoicing_enabled: state.split } }),
}))
vi.mock('@/api/order-cost-bearers', () => ({
  useOrderCostBearers: (_order: string, _signature: string, enabled: boolean) => ({
    data: enabled ? { recall_tasks_without_payer: state.missing } : undefined,
  }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => true }))

registerGermanUiForTests()

const task = (over: Partial<WorkshopTask> = {}) =>
  ({ id: 'task-1', from_recall: true, cost_bearer: 'CUSTOMER', ...over }) as WorkshopTask

const show = (value: WorkshopTask) => render(<TaskRecallPayerNote workshopOrderId="wo-1" task={value} />)

describe('TaskRecallPayerNote (AUT-4590)', () => {
  beforeEach(() => {
    state.split = false
    state.missing = []
  })
  afterEach(cleanup)

  it('marks a recall task while split invoicing is off', () => {
    show(task())
    expect(screen.getByTestId('task-recall-note-task-1')).toHaveTextContent('Rückruf: normalerweise zahlt der Hersteller')
  })

  it('shows nothing on other tasks', () => {
    const { container } = show(task({ from_recall: false }))
    expect(container.firstChild).toBeNull()
  })

  it('says that no payer is set up for warranty', () => {
    state.split = true
    state.missing = ['task-1']
    show(task({ cost_bearer: 'WARRANTY' }))
    expect(screen.getByTestId('task-recall-note-task-1')).toHaveTextContent('Kein Zahler für Garantie hinterlegt')
  })

  it.each([
    ['the payer is set up', 'WARRANTY' as const],
    ['the user chose the customer', 'CUSTOMER' as const],
  ])('shows nothing with split invoicing once %s', (_name, cost_bearer) => {
    state.split = true
    const { container } = show(task({ cost_bearer }))
    expect(container.firstChild).toBeNull()
  })
})
