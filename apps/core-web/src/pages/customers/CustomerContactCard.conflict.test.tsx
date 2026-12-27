import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { deCustomers } from '@/test/de-customers'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import enCustomers from '../../../../../locales/en/customers.json'
import { CustomerContactCard } from './CustomerContactCard'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { customFieldsEnabled: false } }) }))
vi.mock('@/features/tyre-storage/TyreSetsSummary', () => ({ TyreSetsSummary: () => null }))

const CUSTOMER = { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster', phone: '0664 1000001' }
const STORED = '0664 2000002'
const MINE = '0664 3000003'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const patches: unknown[] = []

function mockApi() {
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) => {
    if (init?.method !== 'PATCH') return json(200, { ...CUSTOMER, phone: STORED })
    const body = JSON.parse(String(init.body)) as { expected_values: { phone: string } }
    patches.push(body)
    return body.expected_values.phone === STORED
      ? json(200, { ...CUSTOMER, phone: MINE })
      : json(409, { statusCode: 409, code: 'CUSTOMER_FIELD_CONFLICT', message: 'Changed by someone else in the meantime.' })
  })
}

const card = (customer: object) => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>
      <CustomerContactCard customer={customer as never} />
    </MemoryRouter>
  </QueryClientProvider>
)

function savePhone() {
  const name = deCommon.contactValue.editContact.replace('{{field}}', deCustomers.detail.aria.phone)
  fireEvent.click(screen.getByRole('button', { name }))
  const input = screen.getByLabelText(deCustomers.detail.aria.phone)
  fireEvent.change(input, { target: { value: MINE } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

const button = (name: string) => screen.findByRole('button', { name })

describe('CustomerContactCard: the same field changed by someone else (AUT-4447)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    patches.length = 0
    mockApi()
  })
  afterEach(cleanup)

  it('shows the stored and the typed value and saves the entry when the user chooses it', async () => {
    render(card(CUSTOMER))
    savePhone()

    const dialog = await screen.findByTestId('customer-field-conflict')
    expect(dialog).toHaveTextContent(deCustomers.conflict.title)
    expect(dialog).toHaveTextContent(STORED)
    expect(dialog).toHaveTextContent(MINE)
    fireEvent.click(await button(deCustomers.conflict.keepMine))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deCustomers.detail.updated))
    expect(patches).toEqual([
      { phone: MINE, expected_values: { phone: CUSTOMER.phone } },
      { phone: MINE, expected_values: { phone: STORED } },
    ])
  })

  it('saves nothing when the user keeps the stored value', async () => {
    render(card(CUSTOMER))
    savePhone()

    fireEvent.click(await button(deCustomers.conflict.keepTheirs))

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(deCustomers.conflict.kept))
    expect(toast.success).not.toHaveBeenCalled()
    expect(patches).toHaveLength(1)
    // AUT-4700: the discarded number was never stored, so nobody is asked about consent for it.
    const urls = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))
    expect(urls.filter((url) => url.includes('new-address-consent'))).toEqual([])
  })

  it('writes nothing and offers the entry again when the question is closed', async () => {
    render(card(CUSTOMER))
    savePhone()

    await screen.findByTestId('customer-field-conflict')
    fireEvent.keyDown(screen.getByTestId('customer-field-conflict'), { key: 'Escape' })

    fireEvent.click(await button(deCommon.dataTable.loading.retry))
    expect(await screen.findByTestId('customer-field-conflict')).toHaveTextContent(MINE)
  })

  it('has the question in English too', () => {
    expect(Object.keys(enCustomers.conflict)).toEqual(Object.keys(deCustomers.conflict))
  })
})
