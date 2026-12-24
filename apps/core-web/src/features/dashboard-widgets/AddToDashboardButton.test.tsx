import { accessForRole } from '@/access/test-access'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { DASHBOARD_WIDGET_SOURCE_CUSTOMERS } from '@/features/dashboard-widgets/sources'
import { AddToDashboardButton } from './AddToDashboardButton'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const TRIGGER_NAME = 'Zum Dashboard hinzufügen'
const DUPLICATE_HINT = 'Dieses Widget ist schon auf dem Dashboard'
const TOOLTIP = 'Dieses Ergebnis als Widget auf Ihrem Dashboard anzeigen'

function renderAddButton(entry = '/customers?search=klaus') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[entry]}>
        <DashboardWidgetsProvider userKey="test-user">
          <AddToDashboardButton source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} />
        </DashboardWidgetsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function RewriteUrl() {
  const navigate = useNavigate()
  return <button type="button" onClick={() => void navigate('/customers?search=klaus&sortField=name')}>rewrite</button>
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('AddToDashboardButton', () => {
  it('keeps the dialog inputs when the list rewrites its URL while the dialog is open', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/customers?search=klaus']}>
          <DashboardWidgetsProvider userKey="test-user">
            <AddToDashboardButton source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} />
            <RewriteUrl />
          </DashboardWidgetsProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
    const name = within(screen.getByRole('dialog')).getByRole('textbox')
    fireEvent.change(name, { target: { value: 'Meine Kunden' } })

    fireEvent.click(screen.getByText('rewrite'))

    expect(name).toHaveValue('Meine Kunden')
  })

  it('WHEN the list writes a new filter into its URL after the dialog opened THEN the widget saves it and the untouched name follows', async () => {
    function LateFilter() {
      const navigate = useNavigate()
      return <button type="button" onClick={() => void navigate('/customers?search=huber')}>late filter</button>
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/customers']}>
          <DashboardWidgetsProvider userKey="test-user">
            <AddToDashboardButton source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} />
            <LateFilter />
          </DashboardWidgetsProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
    const dialog = screen.getByRole('dialog')

    fireEvent.click(screen.getByText('late filter'))

    expect(within(dialog).getByLabelText('Widget-Name')).toHaveValue('Kunden · Suche „huber“')
    fireEvent.click(within(dialog).getByRole('button', { name: TRIGGER_NAME }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const [saved] = JSON.parse(window.localStorage.getItem('acp:dashboard-widgets:test-user') ?? '[]') as { href: string }[]
    expect(saved?.href).toContain('search=huber')
  })

  it('names the trigger "Add to dashboard" and no longer "Add to Dashboard"', () => {
    renderAddButton()

    expect(screen.getByRole('button', { name: TRIGGER_NAME })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to Dashboard' })).not.toBeInTheDocument()
  })

  it('shows its one-line tooltip when the trigger receives keyboard focus', async () => {
    renderAddButton()

    act(() => screen.getByRole('button', { name: TRIGGER_NAME }).focus())

    expect(await screen.findByRole('tooltip')).toHaveTextContent(TOOLTIP)
  })

  it('shows its one-line tooltip on hover', async () => {
    renderAddButton()

    fireEvent.pointerMove(screen.getByRole('button', { name: TRIGGER_NAME }))

    expect(await screen.findByRole('tooltip')).toHaveTextContent(TOOLTIP)
  })

  it('dismisses the tooltip when Escape is pressed', async () => {
    renderAddButton()
    const trigger = screen.getByRole('button', { name: TRIGGER_NAME })
    act(() => trigger.focus())
    await screen.findByRole('tooltip')

    fireEvent.keyDown(trigger, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })

  it('still opens the widget dialog from the renamed trigger', async () => {
    renderAddButton()

    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Widget zum Dashboard hinzufügen' })).toBeInTheDocument()
  })

  it('names the default widget after the German source label and the active search', async () => {
    renderAddButton()

    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Widget-Name')).toHaveValue('Kunden · Suche „klaus“')
  })

  it('names a widget without filters after its content, not its display type', async () => {
    renderAddButton('/customers')

    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Widget-Name')).toHaveValue('Kunden')
  })

  it('warns about an identical widget in the dialog, with a link to the dashboard, and still adds it', async () => {
    renderAddButton()
    const addFromDialog = async () => {
      fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
      const dialog = await screen.findByRole('dialog')
      return dialog
    }

    const first = await addFromDialog()
    expect(within(first).queryByText(DUPLICATE_HINT)).not.toBeInTheDocument()
    fireEvent.click(within(first).getByRole('button', { name: TRIGGER_NAME }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const second = await addFromDialog()
    expect(within(second).getByText(DUPLICATE_HINT)).toBeInTheDocument()
    expect(within(second).getByRole('link', { name: 'Zum Dashboard' })).toHaveAttribute('href', '/dashboard')
    fireEvent.click(within(second).getByRole('button', { name: TRIGGER_NAME }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(JSON.parse(window.localStorage.getItem('acp:dashboard-widgets:test-user') ?? '[]')).toHaveLength(2)
  })

  it('shows no duplicate hint once the display type differs', async () => {
    renderAddButton()
    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
    const first = await screen.findByRole('dialog')
    fireEvent.click(within(first).getByRole('button', { name: TRIGGER_NAME }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
    const second = await screen.findByRole('dialog')
    expect(within(second).getByText(DUPLICATE_HINT)).toBeInTheDocument()
    fireEvent.click(within(second).getByLabelText('Anzeigeart'))
    fireEvent.click(await screen.findByRole('option', { name: 'Donut-Diagramm' }))
    expect(within(second).queryByText(DUPLICATE_HINT)).not.toBeInTheDocument()
  })

  it('marks an empty name at the field, keeps the dialog open and clears the error on typing', async () => {
    renderAddButton()
    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
    const dialog = await screen.findByRole('dialog')
    const nameInput = within(dialog).getByLabelText('Widget-Name')
    expect(nameInput).not.toHaveAttribute('aria-invalid')

    fireEvent.change(nameInput, { target: { value: '   ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: TRIGGER_NAME }))

    expect(nameInput).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Bitte geben Sie einen Widget-Namen ein.')
    expect(nameInput).toHaveAccessibleDescription('Bitte geben Sie einen Widget-Namen ein.')
    expect(nameInput).toHaveFocus()

    fireEvent.change(nameInput, { target: { value: 'Kunden' } })
    expect(nameInput).not.toHaveAttribute('aria-invalid')
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps a customised widget name when display type and calculation change', async () => {
    renderAddButton()

    fireEvent.click(screen.getByRole('button', { name: TRIGGER_NAME }))
    const dialog = await screen.findByRole('dialog')
    const nameInput = within(dialog).getByLabelText('Widget-Name')
    const customName = 'Meine Kundenübersicht'
    fireEvent.change(nameInput, { target: { value: customName } })

    fireEvent.click(within(dialog).getByLabelText('Anzeigeart'))
    fireEvent.click(await screen.findByRole('option', { name: 'Donut-Diagramm' }))
    expect(nameInput).toHaveValue(customName)

    fireEvent.click(within(dialog).getByLabelText('Anzeigeart'))
    fireEvent.click(await screen.findByRole('option', { name: 'Kennzahl' }))
    expect(nameInput).toHaveValue(customName)

    fireEvent.click(within(dialog).getByLabelText('Berechnen'))
    fireEvent.click(await screen.findByRole('option', { name: 'Summe (Zahlen / Währung)' }))
    expect(nameInput).toHaveValue(customName)
  })
})
