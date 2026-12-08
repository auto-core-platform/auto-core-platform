import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { DashboardWidgetsProvider, useDashboardWidgets } from './DashboardWidgetsProvider'
import { useRemoveWidgetWithUndo } from './use-remove-widget-with-undo'

registerGermanUiForTests()

const toastMock = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { success: toastMock } }))

const STORAGE_KEY = 'acp:dashboard-widgets:user-1'

function seed(ids: string[]) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(
      ids.map((id) => ({
        id,
        name: `Widget ${id}`,
        sourceKey: 'vehicles',
        sourceLabel: 'Vehicles',
        href: `/vehicles?search=${id}`,
        displayType: 'donut',
        groupByField: 'make',
        createdAt: '2026-10-01T00:00:00.000Z',
      })),
    ),
  )
}

function Probe() {
  const { widgets, addWidget } = useDashboardWidgets()
  const remove = useRemoveWidgetWithUndo()
  return (
    <div>
      <ul>{widgets.map((w) => <li key={w.id}>{w.id}:{w.href}:{w.displayType}</li>)}</ul>
      <button type="button" onClick={() => remove('b')}>remove-b</button>
      <button type="button" onClick={() => addWidget({ name: 'New', sourceKey: 'vehicles', sourceLabel: 'V', href: '/vehicles', displayType: 'list' })}>add</button>
      <button type="button" onClick={() => remove('missing')}>remove-missing</button>
    </div>
  )
}

function renderProbe() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <DashboardWidgetsProvider userKey="user-1"><Probe /></DashboardWidgetsProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  toastMock.mockReset()
})

describe('useRemoveWidgetWithUndo (AUT-1257)', () => {
  it('removes the widget at once and shows an undo toast for 8 seconds', async () => {
    seed(['a', 'b', 'c'])
    renderProbe()

    fireEvent.click(screen.getByText('remove-b'))

    await waitFor(() => expect(screen.queryByText(/^b:/)).not.toBeInTheDocument())
    expect(toastMock).toHaveBeenCalledWith('Widget entfernt', expect.objectContaining({
      duration: 8000,
      action: expect.objectContaining({ label: 'Rückgängig' }),
    }))
  })

  it('restores name, filter, display and position when undo is clicked', async () => {
    seed(['a', 'b', 'c'])
    renderProbe()
    fireEvent.click(screen.getByText('remove-b'))
    await waitFor(() => expect(screen.queryByText(/^b:/)).not.toBeInTheDocument())

    const { action } = toastMock.mock.calls[0][1] as { action: { onClick: () => void } }
    act(() => action.onClick())

    await waitFor(() => {
      const items = screen.getAllByRole('listitem').map((li) => li.textContent)
      expect(items).toEqual(['a:/vehicles?search=a:donut', 'b:/vehicles?search=b:donut', 'c:/vehicles?search=c:donut'])
    })
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')[1]).toMatchObject({ id: 'b', groupByField: 'make' })
  })

  it('does not duplicate the widget when undo is triggered twice', async () => {
    seed(['a', 'b'])
    renderProbe()
    fireEvent.click(screen.getByText('remove-b'))
    await waitFor(() => expect(screen.queryByText(/^b:/)).not.toBeInTheDocument())
    const { action } = toastMock.mock.calls[0][1] as { action: { onClick: () => void } }
    act(() => action.onClick())
    act(() => action.onClick())

    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
  })

  it('shows no toast for an unknown widget id', () => {
    seed(['a'])
    renderProbe()
    fireEvent.click(screen.getByText('remove-missing'))

    expect(toastMock).not.toHaveBeenCalled()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('refuses the restore when the list is full again, so no widget is dropped', async () => {
    seed(Array.from({ length: 30 }, (_, i) => (i === 1 ? 'b' : `w${i}`)))
    renderProbe()
    fireEvent.click(screen.getByText('remove-b'))
    await waitFor(() => expect(screen.queryByText(/^b:/)).not.toBeInTheDocument())
    fireEvent.click(screen.getByText('add'))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(30))
    const { action } = toastMock.mock.calls[0][1] as { action: { onClick: () => void } }
    act(() => action.onClick())

    expect(screen.getAllByRole('listitem')).toHaveLength(30)
    expect(screen.queryByText(/^b:/)).not.toBeInTheDocument()
  })
})
