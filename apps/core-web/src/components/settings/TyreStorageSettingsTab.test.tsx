import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TyreStorageSettingsTab } from './TyreStorageSettingsTab'

const mockFetchJsonWithAuth = vi.fn()
const mockSession = { data: { activeRole: 'ADMIN' as string } }

vi.mock('@/api/api-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/api-error')>()
  return { ...actual, fetchJsonWithAuth: (...args: unknown[]) => mockFetchJsonWithAuth(...args) }
})

vi.mock('@/api/auth-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/auth-session')>()
  return { ...actual, useAuthSession: () => mockSession }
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
}

function serve() {
  mockFetchJsonWithAuth.mockImplementation(async (_url: string, _fallback: unknown, init?: { method?: string; body?: string }) =>
    init?.method === 'PUT' ? { ...stored, ...JSON.parse(init.body ?? '{}') } : stored,
  )
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <TyreStorageSettingsTab />
    </QueryClientProvider>,
  )
}

function putCall() {
  return mockFetchJsonWithAuth.mock.calls.find((call) => (call[2] as { method?: string } | undefined)?.method === 'PUT')
}

describe('TyreStorageSettingsTab', () => {
  beforeEach(() => {
    mockSession.data.activeRole = 'ADMIN'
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

  it('is read-only for non-admin roles', async () => {
    mockSession.data.activeRole = 'SALES'
    renderTab()
    expect(await screen.findByRole('checkbox', { name: 'QR-Scan' })).toBeDisabled()
    expect(screen.getByLabelText('Vorlauf (Arbeitstage)')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument()
  })

  it('shows a retry state when loading fails', async () => {
    mockFetchJsonWithAuth.mockRejectedValue(new Error('boom'))
    renderTab()
    expect(await screen.findByText('Reifenlager-Einstellungen konnten nicht geladen werden.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible()
  })
})
