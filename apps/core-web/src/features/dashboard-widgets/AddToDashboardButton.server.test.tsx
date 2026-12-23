import { accessForRole } from '@/access/test-access'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import enCommon from '../../../../../locales/en/common.json'
import { fetchWithAuth } from '@/api/client'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { DASHBOARD_WIDGET_SOURCE_CUSTOMERS } from '@/features/dashboard-widgets/sources'
import { i18n } from '@/lib/i18n'
import { AddToDashboardButton } from './AddToDashboardButton'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const ADD = 'Zum Dashboard hinzufügen'
const ADDED = 'Widget zum Dashboard hinzugefügt.'
const LIMIT_TEXT = '30 von 30 Widgets. Entfernen Sie zuerst eines.'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  } as unknown as Response
}

function installServer(count: number, create: () => Promise<Response>) {
  const data = Array.from({ length: count }, (_, index) => ({
    id: `w${index}`,
    name: `Widget ${index}`,
    sourceKey: 'workshop-orders',
    sourceLabel: 'Werkstattaufträge',
    href: '/workshop/orders',
    displayType: 'list',
    createdAt: '2026-11-01T10:00:00.000Z',
  }))
  vi.mocked(fetchWithAuth).mockImplementation(async (_input, init) =>
    init?.method === 'POST' ? create() : jsonResponse({ data, defaultsOffered: true }),
  )
}

async function openDialog() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/customers']}>
        <DashboardWidgetsProvider userKey="user-1" tenantId="tenant-a">
          <AddToDashboardButton source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} />
        </DashboardWidgetsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: ADD }))
  return screen.findByRole('dialog')
}

function submit(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText('Widget-Name'), { target: { value: 'Meine Kunden' } })
  fireEvent.click(within(dialog).getByRole('button', { name: ADD }))
}

describe('AddToDashboardButton with the server (AUT-2856)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(async () => {
    cleanup()
    await i18n.changeLanguage('de')
  })

  it('reports success only after the server answered, and sends one request', async () => {
    let answer: (response: Response) => void = () => {}
    installServer(0, () => new Promise((resolve) => (answer = resolve)))
    const dialog = await openDialog()

    submit(dialog)

    const button = within(dialog).getByRole('button', { name: ADD })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('Widget wird gespeichert…')
    expect(toast.success).not.toHaveBeenCalled()

    answer(jsonResponse({}, 201))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(toast.success).toHaveBeenCalledWith(ADDED)
    expect(vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })

  it.each([
    [422, { statusCode: 422, code: 'DASHBOARD_WIDGET_LIMIT' }, 'Maximale Anzahl an Dashboard-Widgets erreicht.'],
    [500, { statusCode: 500 }, 'Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut.'],
  ])('on %i shows only the error and keeps the dialog with its input', async (status, body, message) => {
    installServer(29, async () => jsonResponse(body, status))
    const dialog = await openDialog()

    submit(dialog)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.success).not.toHaveBeenCalled()
    expect(within(dialog).getByLabelText('Widget-Name')).toHaveValue('Meine Kunden')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: ADD })).toBeEnabled())
  })

  it('names the limit and the next step when the dialog opens with 30 widgets', async () => {
    installServer(30, async () => jsonResponse({}, 201))
    const dialog = await openDialog()

    expect(await within(dialog).findByText(LIMIT_TEXT)).toBeInTheDocument()
    const button = within(dialog).getByRole('button', { name: ADD })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(LIMIT_TEXT)
    expect(within(dialog).getByRole('link', { name: 'Zum Dashboard' })).toHaveAttribute('href', '/dashboard')
  })

  it('names the limit in English', async () => {
    i18n.addResourceBundle('en', 'common', enCommon, true, true)
    await i18n.changeLanguage('en')
    installServer(30, async () => jsonResponse({}, 201))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <DashboardWidgetsProvider userKey="user-1" tenantId="tenant-a">
            <AddToDashboardButton source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} />
          </DashboardWidgetsProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common:dashboard.addToDashboard') }))

    expect(await screen.findByText('30 of 30 widgets. Remove one first.')).toBeInTheDocument()
  })
})
