import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { VendorBankCard } from './VendorBankCard'
import { VendorSaveBar } from './VendorSaveBar'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const vendor = {
  id: 'vendor-1',
  name: 'Lieferant',
  email: 'a@example.test',
  account_number: '70001',
  is_active: true,
  iban: null,
  bic: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const VALID_IBAN = 'AT611904300234573201'
let history: unknown[]
let putBodies: Array<Record<string, unknown>>
let putResponse: { status: number; body: unknown }

function json(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response
}

function renderCard({ stored = null as string | null, canEdit = true } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VendorSaveBar>
          <VendorBankCard vendor={{ ...vendor, iban: stored }} canEdit={canEdit} />
        </VendorSaveBar>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  history = []
  putBodies = []
  putResponse = { status: 200, body: vendor }
  vi.mocked(fetchWithAuth).mockImplementation((_input, init) => {
    if (init?.method === 'PUT') {
      putBodies.push(JSON.parse(String(init.body)))
      return Promise.resolve(json(putResponse.status, putResponse.body))
    }
    return Promise.resolve(json(200, history))
  })
})

afterEach(() => vi.clearAllMocks())

describe('VendorBankCard (AUT-1828)', () => {
  it('shows the empty history and sends IBAN and BIC on save', async () => {
    renderCard()
    expect(await screen.findByText(deFinance.vendors.detail.bank.historyEmpty)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('IBAN'), { target: { value: 'AT61 1904 3002 3457 3201' } })
    fireEvent.change(screen.getByLabelText('BIC'), { target: { value: 'BKAUATWW' } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save }))

    await waitFor(() => expect(putBodies).toHaveLength(1))
    expect(putBodies[0]).toMatchObject({ iban: VALID_IBAN, bic: 'BKAUATWW', expected: { iban: '', bic: '' } })
  })

  it('blocks an invalid IBAN at the field with the translated error code and sends nothing', async () => {
    renderCard()
    fireEvent.change(screen.getByLabelText('IBAN'), { target: { value: 'AT611904300234573202' } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent(deErrors.codes.VENDOR_IBAN_INVALID)
    expect(screen.getByLabelText('IBAN')).toHaveAttribute('aria-invalid', 'true')
    expect(putBodies).toHaveLength(0)
  })

  it('shows a server field issue at the BIC field', async () => {
    putResponse = {
      status: 400,
      body: { statusCode: 400, code: 'VENDOR_VALIDATION_FAILED', field_issues: [{ field: 'bic', code: 'VENDOR_BIC_INVALID' }] },
    }
    renderCard()
    fireEvent.change(screen.getByLabelText('IBAN'), { target: { value: VALID_IBAN } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save }))

    expect(await screen.findByText(deErrors.codes.VENDOR_BIC_INVALID)).toBeInTheDocument()
    expect(screen.getByLabelText('BIC')).toHaveAttribute('aria-invalid', 'true')
  })

  it('lists who changed the IBAN and when, with masked values', async () => {
    history = [
      {
        field: 'iban',
        oldValue: null,
        newValue: 'AT61************3201',
        actorEmail: 'buchhaltung@example.test',
        occurredAt: '2026-03-02T09:30:00.000Z',
      },
    ]
    renderCard()
    const list = await screen.findByTestId('vendor-bank-history')
    expect(list).toHaveTextContent('IBAN geändert am')
    expect(list).toHaveTextContent('buchhaltung@example.test')
    expect(list).toHaveTextContent('AT61************3201')
    expect(list).not.toHaveTextContent(VALID_IBAN)
  })
})

describe('VendorBankCard IBAN confirmation (AUT-3702)', () => {
  const bank = deFinance.vendors.detail.bank

  it('blocks replacing a stored IBAN until name and date are given, then sends them', async () => {
    renderCard({ stored: VALID_IBAN })
    expect(screen.queryByTestId('vendor-bank-confirmation')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('IBAN'), { target: { value: 'DE89370400440532013000' } })
    const save = screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save })
    expect(save).toBeDisabled()
    expect(save).toHaveAccessibleDescription(bank.confirmMissing)

    fireEvent.change(screen.getByLabelText(`${bank.confirmName} *`), { target: { value: 'Frau Huber' } })
    fireEvent.change(screen.getByLabelText(`${bank.confirmDate} *`), { target: { value: '15.01.2020' } })
    fireEvent.click(save)

    await waitFor(() => expect(putBodies).toHaveLength(1))
    expect(putBodies[0]).toMatchObject({
      iban: 'DE89370400440532013000',
      bankConfirmation: { contactName: 'Frau Huber', confirmedOn: '2020-01-15' },
    })
  })

  it('shows masked values read-only without the bank right', () => {
    renderCard({ stored: 'AT61************3201', canEdit: false })
    expect(screen.getByLabelText('IBAN')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: deFinance.vendors.detail.saveBar.save })).not.toBeInTheDocument()
    expect(screen.getByText(bank.readOnlyHint)).toBeInTheDocument()
  })
})
