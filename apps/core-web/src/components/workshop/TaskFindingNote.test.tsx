import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkshopTask } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { orderFindingsQuery } from './MechanicFindingAdvisorPanel'
import { TaskFindingNote } from './TaskFindingNote'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth }))

const FINDING = { proposal_id: 'p1', status: 'EXECUTED', workshop_task_id: 'task-1', created_task_id: 'task-new' }

beforeEach(async () => {
  await changeUiLanguage('de')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function show(taskId: string, cached?: unknown) {
  const client = new QueryClient()
  if (cached) client.setQueryData(orderFindingsQuery('order-1').queryKey, cached)
  return render(
    <MemoryRouter initialEntries={['/workshop/orders/order-1?from=board&focusTask=task-new']}>
      <QueryClientProvider client={client}>
        <div data-testid='note'>
          <TaskFindingNote workshopOrderId='order-1' task={{ id: taskId } as WorkshopTask} />
        </div>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('TaskFindingNote (AUT-4825)', () => {
  it.each([
    ['de' as const, 'Aus Mechaniker-Befund'],
    ['en' as const, 'From mechanic finding'],
  ])('links the task to its finding from the loaded list (%s)', async (language, name) => {
    await changeUiLanguage(language)
    show('task-new', { data: [FINDING] })
    expect(screen.getByRole('link', { name })).toHaveAttribute(
      'href',
      '/workshop/orders/order-1?from=board#mechanic-finding-p1',
    )
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('shows nothing on a task that no finding created', () => {
    show('task-1', { data: [FINDING] })
    expect(screen.getByTestId('note')).toBeEmptyDOMElement()
  })

  it('shows nothing and sends no request while the findings are not loaded', () => {
    show('task-new')
    expect(screen.getByTestId('note')).toBeEmptyDOMElement()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
