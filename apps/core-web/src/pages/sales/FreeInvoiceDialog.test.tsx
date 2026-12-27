import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { deSales } from '@/test/de-sales'
import { NewInvoiceButton } from './InvoiceOrderPickerDialog'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const navigate = vi.fn()
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigate,
}))

const copy = deSales.invoices.free
const http = (status: number, body: unknown) =>
  ({ ok: status < 400, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) }) as Response
const anna = { id: 'c1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Pichler' }
const page = (data: unknown[]) => http(200, { data, meta: { total: data.length, page: 1, pageSize: 20, pageCount: 1 } })

let customers: unknown[] = [anna]
let createStatus = 201

function answer(url: string) {
  if (url.includes('/api/sales/free-invoices')) {
    return http(createStatus, createStatus < 400 ? { id: 'inv-9' } : { message: 'locked' })
  }
  if (url.includes('/api/customers/c1')) return http(200, { ...anna, vehicles: [] })
  if (url.includes('/api/customers')) return page(customers)
  return page([])
}

function renderButton(entry = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <NewInvoiceButton submit={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openFromList = () => {
  renderButton()
  fireEvent.click(screen.getByRole('button', { name: deSales.invoices.list.newInvoice }))
  fireEvent.click(screen.getByRole('button', { name: copy.title }))
}

const createCalls = () =>
  vi.mocked(fetchWithAuth).mock.calls.filter(([url]) => String(url).includes('/api/sales/free-invoices'))

beforeEach(() => {
  vi.clearAllMocks()
  customers = [anna]
  createStatus = 201
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => answer(String(url)))
})

describe('Free invoice (AUT-3333)', () => {
  it('reaches the empty draft in three clicks from the invoice list', async () => {
    openFromList()
    fireEvent.click(await screen.findByRole('button', { name: 'Anna Pichler' }))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/sales/invoices/inv-9/edit'))
    expect(JSON.parse(String(createCalls()[0][1]?.body))).toEqual({ customerId: 'c1' })
  })

  it('opens with the linked customer and creates only on the button', async () => {
    renderButton('/?action=invoice.createFree&customerId=c1')

    expect(await screen.findByText('Anna Pichler')).toBeInTheDocument()
    expect(createCalls()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: copy.create }))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/sales/invoices/inv-9/edit'))
  })

  it('says when no customer matches', async () => {
    customers = []
    openFromList()

    expect(await screen.findByText(copy.empty)).toBeInTheDocument()
  })

  it('shows a refused create and stays open', async () => {
    createStatus = 400
    openFromList()
    fireEvent.click(await screen.findByRole('button', { name: 'Anna Pichler' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: copy.title })).toBeInTheDocument()
    expect(navigate).not.toHaveBeenCalled()
  })
})
