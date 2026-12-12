import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { DashboardWidgetsGrid } from './DashboardWidgetsGrid'
import { DashboardWidgetsProvider } from './DashboardWidgetsProvider'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'

registerGermanUiForTests()

const toastMocks = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMocks }))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { effectiveCapabilities: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true } }, isPending: false }),
}))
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

function stored(): DashboardWidget[] {
  return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]') as DashboardWidget[]
}

function renderGrid() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/customers']}>
        <DashboardWidgetsProvider userKey="menu-user">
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

beforeEach(() => {
  window.localStorage.clear()
  toastMocks.error.mockClear()
})
afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

async function openEditDialog(name: string) {
  await openMenu(name)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Bearbeiten' }))
  return screen.findByRole('dialog', { name: 'Widget bearbeiten' })
}

async function choose(dialog: HTMLElement, label: string, option: string) {
  fireEvent.click(within(dialog).getByLabelText(label))
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

describe('dashboard widget menu', () => {
  it('disables Nach oben for the first and Nach unten for the last widget', async () => {
    seed([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }])
    renderGrid()

    await openMenu('Alpha')
    expect(await screen.findByRole('menuitem', { name: 'Nach oben' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: 'Nach unten' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('rejects an empty name when editing: error at the field, dialog stays open, nothing saved', async () => {
    seed([{ id: 'a', name: 'Alpha' }])
    renderGrid()

    const dialog = await openEditDialog('Alpha')
    fireEvent.change(within(dialog).getByLabelText('Widget-Name'), { target: { value: '   ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

    expect(within(dialog).getByLabelText('Widget-Name')).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Bitte geben Sie einen Widget-Namen ein.')
    expect(screen.getByRole('dialog', { name: 'Widget bearbeiten' })).toBeInTheDocument()
    expect(stored().map((w) => w.name)).toEqual(['Alpha'])
  })

  it('switches Liste to Kennzahl with a sum column', async () => {
    seed([{ id: 's', name: 'Umsatz', sourceKey: 'sales-orders', sourceLabel: 'Kundenaufträge', href: '/sales-orders' }])
    renderGrid()

    const dialog = await openEditDialog('Umsatz')
    await choose(dialog, 'Anzeigeart', 'Kennzahl')
    await choose(dialog, 'Berechnen', 'Summe (Zahlen / Währung)')
    await choose(dialog, 'Summenspalte', 'Gesamtbetrag')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(stored()[0]).toMatchObject({ displayType: 'metric', metricCalculation: 'sum', metricField: 'total_amount' }))
    expect(stored()[0].groupByField).toBeUndefined()
  })

  it('switches Liste to Donut with a grouping', async () => {
    seed([{ id: 's', name: 'Umsatz', sourceKey: 'sales-orders', sourceLabel: 'Kundenaufträge', href: '/sales-orders' }])
    renderGrid()

    const dialog = await openEditDialog('Umsatz')
    await choose(dialog, 'Anzeigeart', 'Donut-Diagramm')
    await choose(dialog, 'Gruppieren nach', 'Status')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(stored()[0]).toMatchObject({ displayType: 'donut', groupByField: 'status' }))
    expect(stored()[0].metricCalculation).toBeUndefined()
  })

  it('prefills the shown name of a legacy English widget and adopts the new default on switching to Kennzahl', async () => {
    seed([{ id: 'k', name: 'Customers List', sourceKey: 'customers', sourceLabel: 'Customers', href: '/customers' }])
    renderGrid()

    const dialog = await openEditDialog('Kunden Liste')
    const nameInput = within(dialog).getByLabelText('Widget-Name')
    expect(nameInput).toHaveValue('Kunden Liste')

    await choose(dialog, 'Anzeigeart', 'Kennzahl')
    expect(nameInput).toHaveValue('Kunden Gesamt')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(stored()[0]).toMatchObject({ name: 'Kunden Gesamt', displayType: 'metric' }))
  })
})
