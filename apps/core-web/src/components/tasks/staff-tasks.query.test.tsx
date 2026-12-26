import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCustomerActivity } from '@/api/customers'
import { staffTaskKeys, type StaffTask } from '@/api/staff-tasks'
import { accessForRole } from '@/access/test-access'
import { todayInputValue } from '@/lib/date-utils'
import deTasks from '../../../../../locales/de/tasks.json' with { type: 'json' }
import { MyTasksCard } from './MyTasksCard'

const server = vi.hoisted(() => ({ tasks: [] as unknown[], unread: 0, calls: [] as string[] }))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(async (url: string) => {
    server.calls.push(url)
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
    if (url === '/api/tasks/mine') return json({ tasks: server.tasks, follow_ups: [], for_reassignment: [] })
    if (url === '/api/tasks/notices') return json({ unread: server.unread })
    if (url === '/api/tasks/notices/read') {
      server.unread = 0
      return json({ unread: 0 })
    }
    if (url.endsWith('/result')) return json({ status: 'DONE', links: [{ type: 'customer', id: 'c-1', label: 'Muster' }] })
    return json({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 20 } })
  }),
}))

const task = (overrides: Partial<StaffTask>) =>
  ({
    id: 't-1',
    kind: 'CALLBACK',
    priority: 'NORMAL',
    status: 'OPEN',
    text: 'Erste Aufgabe',
    due_on: todayInputValue(),
    due_time: null,
    bucket: 'TODAY',
    assignee_member_id: 'me-1',
    assignee_name: 'Ich Selbst',
    can_work: true,
    can_reassign: true,
    is_new: true,
    call_attempts: 0,
    links: [],
    hidden_links: 0,
    ...overrides,
  }) as StaffTask

const calls = (url: string) => server.calls.filter((call) => call.startsWith(url)).length

function History() {
  useCustomerActivity('c-1')
  return null
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MyTasksCard />
        <History />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

beforeEach(() => {
  server.tasks = [task({})]
  server.unread = 1
  server.calls = []
})
afterEach(cleanup)

describe('My tasks card with a real query client', () => {
  it('keeps the "Neu" mark after reading the notice and loads a task the badge counts later', async () => {
    const client = renderCard()
    expect(await screen.findByText('Erste Aufgabe')).toBeInTheDocument()
    await waitFor(() => expect(calls('/api/tasks/notices/read')).toBe(1))
    await waitFor(() => expect(client.getQueryData(staffTaskKeys.notices())).toEqual({ unread: 0 }))
    expect(screen.getByText(deTasks.new)).toBeInTheDocument()
    expect(calls('/api/tasks/mine')).toBe(1)

    server.tasks = [task({ is_new: false }), task({ id: 't-2', text: 'Zweite Aufgabe' })]
    server.unread = 1
    await client.refetchQueries({ queryKey: staffTaskKeys.notices() })

    expect(await screen.findByText('Zweite Aufgabe')).toBeInTheDocument()
    await waitFor(() => expect(calls('/api/tasks/notices/read')).toBe(2))
  })

  it('reloads the customer history once a task is done', async () => {
    renderCard()
    await waitFor(() => expect(calls('/api/customers/c-1/activity')).toBe(1))
    fireEvent.click(await screen.findByRole('button', { name: deTasks.buttons.done }))
    await waitFor(() => expect(calls('/api/customers/c-1/activity')).toBe(2))
  })
})
