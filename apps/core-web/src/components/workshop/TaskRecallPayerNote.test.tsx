import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import type { WorkshopTask } from '@/api/types'
import { TaskRecallPayerNote } from './TaskRecallPayerNote'

const state = { split: false, missing: [] as string[] }

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data: { split_invoicing_enabled: state.split } }),
}))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(async () => new Response(JSON.stringify({ recall_tasks_without_payer: state.missing }))),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => true }))

registerGermanUiForTests()

const task = (over: Partial<WorkshopTask> = {}) =>
  ({ id: 'task-1', from_recall: true, cost_bearer: 'CUSTOMER', ...over }) as WorkshopTask

function show(value: WorkshopTask) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const note = (next: WorkshopTask) => (
    <QueryClientProvider client={client}>
      <TaskRecallPayerNote workshopOrderId="wo-1" task={next} />
    </QueryClientProvider>
  )
  const view = render(note(value))
  return { ...view, change: (next: WorkshopTask) => view.rerender(note(next)), client }
}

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

  it('says that no payer is set up for warranty', async () => {
    state.split = true
    state.missing = ['task-1']
    show(task({ cost_bearer: 'WARRANTY' }))
    expect(await screen.findByTestId('task-recall-note-task-1')).toHaveTextContent('Kein Zahler für Garantie hinterlegt')
  })

  it.each(['CUSTOMER', 'GOODWILL'] as const)('drops the warranty hint at once when the cost bearer becomes %s', async (next) => {
    state.split = true
    state.missing = ['task-1']
    const view = show(task({ cost_bearer: 'WARRANTY' }))
    await screen.findByTestId('task-recall-note-task-1')
    state.missing = []

    view.change(task({ cost_bearer: next }))

    expect(screen.queryByTestId('task-recall-note-task-1')).toBeNull()
    await waitFor(() => expect(view.client.isFetching()).toBe(0))
    expect(screen.queryByTestId('task-recall-note-task-1')).toBeNull()
  })

  it.each([
    ['the payer is set up', 'WARRANTY' as const],
    ['the user chose the customer', 'CUSTOMER' as const],
  ])('shows nothing with split invoicing once %s', async (_name, cost_bearer) => {
    state.split = true
    const { container, client } = show(task({ cost_bearer }))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(container.firstChild).toBeNull()
  })
})
