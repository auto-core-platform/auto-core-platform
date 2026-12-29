import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import type { WorkshopTask } from '@/api/types'
import { TaskCostBearerControl } from './TaskCostBearerControl'

const mutateAsync = vi.fn()
const state = { enabled: true }

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data: { split_invoicing_enabled: state.enabled } }),
}))
vi.mock('@/components/workshop/TaskPayerControl', () => ({
  TaskPayerControl: ({ task }: { task: { id: string } }) => <div data-testid="task-payer">{task.id}</div>,
}))
vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopTask: () => ({ mutateAsync, isPending: false }),
  // No price would change, so the payer is changed without a question (AUT-4749).
  usePayerChangePreview: () => ({
    mutateAsync: vi.fn().mockResolvedValue({ state: 'state-1', lines: [] }),
    isPending: false,
  }),
  useUndoPayerChange: () => ({ mutateAsync: vi.fn() }),
}))

registerGermanUiForTests()

const task = { id: 'task-1', cost_bearer: 'WARRANTY' } as WorkshopTask

describe('TaskCostBearerControl (AUT-640)', () => {
  beforeEach(() => {
    state.enabled = true
    mutateAsync.mockReset()
  })
  afterEach(cleanup)

  it('renders nothing while split invoicing is off', () => {
    state.enabled = false
    const { container } = render(<TaskCostBearerControl workshopOrderId="wo-1" task={task} readOnly={false} />)
    expect(container.firstChild).toBeNull()
  })

  it('shows the cost bearer of the task when split invoicing is on', () => {
    render(<TaskCostBearerControl workshopOrderId="wo-1" task={task} readOnly={false} />)
    expect(screen.getByTestId('task-cost-bearer-task-1')).toBeTruthy()
    expect(screen.getByRole('combobox')).toHaveTextContent('Garantie')
  })

  it('offers a payer on warranty and goodwill work only (AUT-4587)', () => {
    const { rerender } = render(<TaskCostBearerControl workshopOrderId="wo-1" task={task} readOnly={false} />)
    expect(screen.getByTestId('task-payer')).toBeTruthy()
    rerender(
      <TaskCostBearerControl workshopOrderId="wo-1" task={{ ...task, cost_bearer: 'CUSTOMER' }} readOnly={false} />,
    )
    expect(screen.queryByTestId('task-payer')).toBeNull()
  })

  it('offers a payer on a customer task with a goodwill line, as after an approval (AUT-4587)', () => {
    const approved = { ...task, cost_bearer: 'CUSTOMER', lineItems: [{ id: 'line-1', costBearer: 'GOODWILL' }] }
    render(<TaskCostBearerControl workshopOrderId="wo-1" task={approved as unknown as WorkshopTask} readOnly={false} />)
    expect(screen.getByRole('combobox')).toHaveTextContent('Kunde')
    expect(screen.getByTestId('task-payer').textContent).toBe('task-1')
  })

  it('locks the select on an invoiced order', () => {
    render(<TaskCostBearerControl workshopOrderId="wo-1" task={task} readOnly />)
    expect(screen.getByRole('combobox')).toBeDisabled()
  })
})
