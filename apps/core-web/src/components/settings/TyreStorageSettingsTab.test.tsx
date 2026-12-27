import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { useAuthSession } from '@/api/auth-session'
import { TyreStorageSettingsTab } from './TyreStorageSettingsTab'

const mockFetchJsonWithAuth = vi.fn()

vi.mock('@/api/api-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/api-error')>()
  return { ...actual, fetchJsonWithAuth: (...args: unknown[]) => mockFetchJsonWithAuth(...args) }
})

const stored = {
  recommendationOverrides: {},
  summerSwapMonth: 4,
  summerSwapDay: 1,
  winterSwapMonth: 10,
  winterSwapDay: 15,
  dueForSwapDays: 14,
  tyreQrScanEnabled: false,
  tyrePrepareListEnabled: true,
  tyreStorageReceiptEnabled: false,
  prepareLeadWorkingDays: 1,
  storageFeeCents: null,
  storageFeeDescription: null,
  storageFeeCurrentPeriod: null,
  storageFeeGraceWeeks: 6,
}

const mockSession = { role: 'ADMIN' as FixtureRole }

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mockSession.role),
  useRetryAccess: vi.fn(),
}))

let sessionQrFlag = false

function serve() {
  sessionQrFlag = false
  mockFetchJsonWithAuth.mockImplementation(async (url: string, _fallback: unknown, init?: { method?: string; body?: string }) => {
    if (url === '/api/auth/me') return { tyreQrScanEnabled: sessionQrFlag }
    if (init?.method === 'PUT') {
      const body = JSON.parse(init.body ?? '{}')
      sessionQrFlag = body.tyreQrScanEnabled ?? sessionQrFlag
      return { ...stored, ...body }
    }
    return stored
  })
}

function SessionProbe() {
  const { data } = useAuthSession('test-user')
  return <output data-testid="session-qr">{String(data?.tyreQrScanEnabled)}</output>
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProbe />
      <TyreStorageSettingsTab />
    </QueryClientProvider>,
  )
}

function putCall() {
  return mockFetchJsonWithAuth.mock.calls.find((call) => (call[2] as { method?: string } | undefined)?.method === 'PUT')
}

describe('TyreStorageSettingsTab', () => {
  beforeEach(() => {
    mockSession.role = 'ADMIN'
    serve()
  })
  afterEach(() => {
    cleanup()
    mockFetchJsonWithAuth.mockReset()
  })

  it('shows the switches, lead time and swap settings with stored values', async () => {
    renderTab()
    expect(await screen.findByRole('checkbox', { name: 'QR-Scan' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Morgen vorbereiten' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Einlagerungsschein' })).toBeDisabled()
    expect(screen.getByLabelText('Vorlauf (Arbeitstage)')).toHaveValue(1)
    expect(screen.getByLabelText('Sommer: Monat')).toHaveValue(4)
    expect(screen.getByLabelText('Winter: Tag')).toHaveValue(15)
  })

  it('keeps the receipt switch disabled and out of the PUT body', async () => {
    renderTab()
    const receipt = await screen.findByRole('checkbox', { name: 'Einlagerungsschein' })
    fireEvent.click(receipt)
    expect(receipt).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(putCall()).toBeDefined())
    expect(JSON.parse((putCall()?.[2] as { body: string }).body)).not.toHaveProperty('tyreStorageReceiptEnabled')
  })

  it('sends prepareLeadWorkingDays 2 with PUT', async () => {
    renderTab()
    fireEvent.change(await screen.findByLabelText('Vorlauf (Arbeitstage)'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(putCall()).toBeDefined())
    expect(putCall()?.[0]).toBe('/api/tyre-sets/settings')
    expect(JSON.parse((putCall()?.[2] as { body: string }).body)).toMatchObject({ prepareLeadWorkingDays: 2 })
  })

  it.each(['0', '11'])('blocks saving lead time %s with an inline error', async (value) => {
    renderTab()
    fireEvent.change(await screen.findByLabelText('Vorlauf (Arbeitstage)'), { target: { value } })
    expect(screen.getByRole('alert')).toHaveTextContent('Ungültiger Wert')
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    expect(putCall()).toBeUndefined()
  })

  it('sends tyreQrScanEnabled true after switching QR-Scan on', async () => {
    renderTab()
    fireEvent.click(await screen.findByRole('checkbox', { name: 'QR-Scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(putCall()).toBeDefined())
    expect(JSON.parse((putCall()?.[2] as { body: string }).body)).toMatchObject({ tyreQrScanEnabled: true })
  })

  it('refetches the session after saving so the QR flag is true without a reload', async () => {
    renderTab()
    await waitFor(() => expect(screen.getByTestId('session-qr')).toHaveTextContent('false'))
    fireEvent.click(await screen.findByRole('checkbox', { name: 'QR-Scan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(screen.getByTestId('session-qr')).toHaveTextContent('true'))
  })

  it('keeps the saved lead time in the form after saving', async () => {
    renderTab()
    const lead = await screen.findByLabelText('Vorlauf (Arbeitstage)')
    fireEvent.change(lead, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(putCall()).toBeDefined())
    expect(screen.getByLabelText('Vorlauf (Arbeitstage)')).toHaveValue(5)
  })

  it('AUT-3453: WHEN SALES opens the settings THEN fees and switches are read-only and there is no save button', async () => {
    mockSession.role = 'SALES'
    renderTab()

    expect(await screen.findByRole('checkbox', { name: 'QR-Scan' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Morgen vorbereiten' })).toBeDisabled()
    expect(screen.getByLabelText('Vorlauf (Arbeitstage)')).toHaveAttribute('readonly')
    expect(screen.getByTestId('tyre-storage-fee-settings').querySelectorAll('input:not([readonly])')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument()
  })

  it('shows a retry state when loading fails', async () => {
    mockFetchJsonWithAuth.mockRejectedValue(new Error('boom'))
    renderTab()
    expect(await screen.findByText('Reifenlager-Einstellungen konnten nicht geladen werden.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
  })

  it('saves the storage fee in cents with its position text (AUT-2099)', async () => {
    renderTab()
    fireEvent.change(await screen.findByLabelText('Betrag netto (€)'), { target: { value: '45,50' } })
    fireEvent.change(screen.getByLabelText('Text der Position'), { target: { value: 'Einlagerung Winterräder' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(putCall()).toBeDefined())
    expect(JSON.parse((putCall()?.[2] as { body: string }).body)).toMatchObject({
      storageFeeCents: 4550,
      storageFeeDescription: 'Einlagerung Winterräder',
    })
    expect(screen.getByLabelText('Betrag netto (€)')).toHaveValue('45,50')
  })

  it('AUT-4694: shows the grace period of 6 weeks and saves a changed one', async () => {
    renderTab()
    const grace = await screen.findByLabelText('Nachfrist nach Wechsel (Wochen)')
    expect(grace).toHaveValue(6)
    fireEvent.change(grace, { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(putCall()).toBeDefined())
    expect(JSON.parse((putCall()?.[2] as { body: string }).body)).toMatchObject({ storageFeeGraceWeeks: 8 })
  })

  it('removes the fee when the amount is cleared', async () => {
    mockFetchJsonWithAuth.mockImplementation(async (_url: string, _fallback: unknown, init?: { method?: string; body?: string }) =>
      init?.method === 'PUT' ? { ...stored, ...JSON.parse(init.body ?? '{}') } : { ...stored, storageFeeCents: 6000 },
    )
    renderTab()
    const amount = await screen.findByLabelText('Betrag netto (€)')
    expect(amount).toHaveValue('60,00')
    fireEvent.change(amount, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(putCall()).toBeDefined())
    expect(JSON.parse((putCall()?.[2] as { body: string }).body)).toMatchObject({ storageFeeCents: null })
  })

  it('flags a swap day the month does not have (31 Feb) at the day field and blocks saving', async () => {
    renderTab()
    fireEvent.change(await screen.findByLabelText('Sommer: Monat'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Sommer: Tag'), { target: { value: '31' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Dieser Monat hat höchstens 29 Tage')
    expect(screen.getByLabelText('Sommer: Tag')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Sommer: Tag'), { target: { value: '29' } })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
  })

  it('blocks saving an invalid fee with an inline error', async () => {
    renderTab()
    fireEvent.change(await screen.findByLabelText('Betrag netto (€)'), { target: { value: 'abc' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Ungültiger Wert')
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
  })
})
