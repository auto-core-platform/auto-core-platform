import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { DashboardWidgetsGrid } from './DashboardWidgetsGrid'
import { DashboardWidgetsProvider } from './DashboardWidgetsProvider'
import { AddToDashboardButton } from './AddToDashboardButton'
import { DASHBOARD_WIDGET_SOURCE_CUSTOMERS, dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({
  fetchWithAuth: vi.fn(async () => ({ ok: true, json: async () => ({ data: [], total: 0 }) })),
}))

const STORAGE_KEY = 'acp:dashboard-widgets:menu-user'

function seed(widgets: Array<Pick<DashboardWidget, 'id' | 'name'> & Partial<DashboardWidget>>) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(
      widgets.map((w) => ({
        sourceKey: 'customers',
        sourceLabel: 'Kunden',
        href: '/customers',
        displayType: 'list',
        createdAt: '2026-10-01T00:00:00.000Z',
        ...w,
      })),
    ),
  )
}

function storedNames(): string[] {
  return (JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]') as DashboardWidget[]).map((w) => w.name)
}

function renderGrid() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/customers']}>
        <DashboardWidgetsProvider userKey="menu-user">
          <AddToDashboardButton source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} />
          <DashboardWidgetsGrid sourcesByKey={dashboardWidgetSourcesByKey} />
        </DashboardWidgetsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openMenu(name: string) {
  const trigger = await screen.findByRole('button', { name: `Menü für Widget ${name}` })
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
}

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('dashboard widget menu', () => {
  it('moves a widget up and persists the order', async () => {
    seed([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }])
    renderGrid()

    await openMenu('Beta')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Nach oben' }))

    await waitFor(() => expect(storedNames()).toEqual(['Beta', 'Alpha']))
  })

  it('disables Nach oben for the first and Nach unten for the last widget', async () => {
    seed([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }])
    renderGrid()

    await openMenu('Alpha')
    expect(await screen.findByRole('menuitem', { name: 'Nach oben' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: 'Nach unten' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('opens the edit dialog prefilled and saves a new name and display type', async () => {
    seed([{ id: 'a', name: 'Alpha' }])
    renderGrid()

    await openMenu('Alpha')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Bearbeiten' }))

    const dialog = await screen.findByRole('dialog', { name: 'Widget bearbeiten' })
    const nameInput = within(dialog).getByLabelText('Widget-Name') as HTMLInputElement
    expect(nameInput.value).toBe('Alpha')

    fireEvent.change(nameInput, { target: { value: 'Umbenannt' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(storedNames()).toEqual(['Umbenannt']))
    expect(await screen.findByText('Umbenannt')).toBeInTheDocument()
  })

  it('rejects an empty name when editing', async () => {
    seed([{ id: 'a', name: 'Alpha' }])
    renderGrid()

    await openMenu('Alpha')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Bearbeiten' }))
    const dialog = await screen.findByRole('dialog', { name: 'Widget bearbeiten' })
    fireEvent.change(within(dialog).getByLabelText('Widget-Name'), { target: { value: '   ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

    expect(storedNames()).toEqual(['Alpha'])
  })

  it('appends new widgets at the end', async () => {
    seed([{ id: 'a', name: 'Alpha' }])
    renderGrid()

        fireEvent.click(screen.getByRole('button', { name: 'Zum Dashboard hinzufügen' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Widget-Name'), { target: { value: 'Neu' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zum Dashboard hinzufügen' }))

    await waitFor(() => expect(storedNames()).toEqual(['Alpha', 'Neu']))
  })
})
