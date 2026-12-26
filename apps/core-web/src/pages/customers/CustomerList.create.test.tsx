import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { fetchWithAuth } from '@/api/client'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { fillRequiredCustomerFields } from '@/test/customer-dialog-fill'
import { deCustomers } from '@/test/de-customers'
import deCommon from '../../../../../locales/de/common.json'
import CustomerList from './CustomerList'

// Only the network boundary is faked. The real list, create dialog, create mutation and customers query run together.
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const httpResponse = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response

const serverCustomer = (id: string, first: string, last: string) => ({
  id,
  type: 'PRIVATE',
  first_name: first,
  last_name: last,
  company_name: null,
  email: null,
  phone: null,
  address_city: 'Wien',
  address_country: 'AT',
})

type FakeServer = { customers: ReturnType<typeof serverCustomer>[]; gets: number; posts: Record<string, unknown>[]; postGate: Deferred<Response> | null }
let server: FakeServer

/** A non-cursor sort keeps the paged offset list whose refetch lifecycle these tests cover (AUT-957). */
const OFFSET_LIST = '/customers?sortField=last_name&sortDirection=asc'

function renderList() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[OFFSET_LIST]}>
            <Routes>
              <Route path="/customers" element={<CustomerList />} />
            </Routes>
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

/** Opens the real create dialog, fills it and clicks one of the two create buttons. */
async function fillAndSubmit(button: string, extra: { email?: string; phone?: string } = {}) {
  fireEvent.click(await screen.findByRole('button', { name: deCustomers.list.addCustomer }))
  fireEvent.change(await screen.findByLabelText(deCustomers.dialog.firstName), { target: { value: 'Pia' } })
  fireEvent.change(screen.getByLabelText(deCustomers.dialog.lastName), { target: { value: 'Pilot' } })
  fillRequiredCustomerFields({ firstName: true })
  if (extra.email) fireEvent.change(screen.getByLabelText(deCustomers.dialog.email), { target: { value: extra.email } })
  if (extra.phone) fireEvent.change(screen.getByLabelText(deCustomers.dialog.phone), { target: { value: extra.phone } })
  fireEvent.click(screen.getByRole('button', { name: button }))
}


beforeEach(() => {
  server = { customers: [], gets: 0, posts: [], postGate: null }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const target = String(url)
    if (target.startsWith('/api/customers/capped-count')) {
      return httpResponse(200, { count: server.customers.length, isCapped: false })
    }
    if (target.startsWith('/api/customers')) {
      if (init?.method === 'POST') {
        server.posts.push(JSON.parse(String(init.body)))
        return server.postGate ? server.postGate.promise : httpResponse(201, serverCustomer('srv-1', 'Pia', 'Pilot'))
      }
      server.gets += 1
      return httpResponse(200, {
        data: server.customers,
        meta: { total: server.customers.length, page: 1, pageSize: 10, pageCount: 1 },
      })
    }
    if (target.startsWith('/api/parts-price-groups')) return httpResponse(200, [])
    return httpResponse(200, { data: [] })
  })
})

afterEach(() => {
  cleanup()
  vi.mocked(fetchWithAuth).mockReset()
})

describe('CustomerList create waits for the server (AUT-2469)', () => {
  const buttons = [deCustomers.dialog.createCustomer, deCustomers.dialog.createAndOpen]

  it.each(buttons)('"%s" shows no placeholder row while the create is open, then the server row', async (button) => {
    renderList()
    await screen.findByText(deCustomers.list.empty)
    server.postGate = deferred<Response>()
    await fillAndSubmit(button)
    await waitFor(() => expect(server.posts).toHaveLength(1))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText('Pia Pilot')).not.toBeInTheDocument()

    server.customers = [serverCustomer('srv-1', 'Pia', 'Pilot')]
    server.postGate.resolve(httpResponse(201, serverCustomer('srv-1', 'Pia', 'Pilot')))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it.each(buttons)('"%s" keeps the dialog, inputs and an empty list after a 500', async (button) => {
    renderList()
    await screen.findByText(deCustomers.list.empty)
    server.postGate = deferred<Response>()
    await fillAndSubmit(button)
    await waitFor(() => expect(server.posts).toHaveLength(1))
    server.postGate.resolve(httpResponse(500, { message: 'boom' }))

    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeInTheDocument()
    expect(screen.getByLabelText(deCustomers.dialog.lastName)).toHaveValue('Pilot')
    expect(screen.getByText(deCustomers.list.empty)).toBeInTheDocument()
    expect(screen.queryByText('Pia Pilot')).not.toBeInTheDocument()
  })

  it.each(buttons)('"%s" sends nothing for an invalid e-mail or phone', async (button) => {
    renderList()
    await screen.findByText(deCustomers.list.empty)
    await fillAndSubmit(button, { email: 'kein-email', phone: 'abc' })

    expect(await screen.findByText(deCustomers.dialog.errors.email)).toBeInTheDocument()
    expect(screen.getByText(deCustomers.dialog.errors.phone)).toBeInTheDocument()
    expect(server.posts).toHaveLength(0)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each(buttons)('"%s" sends one create when clicked twice while the server has not answered', async (button) => {
    renderList()
    await screen.findByText(deCustomers.list.empty)
    server.postGate = deferred<Response>()
    await fillAndSubmit(button)
    fireEvent.click(screen.getByRole('button', { name: button }))
    await new Promise((done) => setTimeout(done, 50))
    expect(server.posts).toHaveLength(1)
  })

  it('shows no old failure message when the dialog is cancelled and opened again', async () => {
    renderList()
    await screen.findByText(deCustomers.list.empty)
    server.postGate = deferred<Response>()
    await fillAndSubmit(deCustomers.dialog.createCustomer)
    await waitFor(() => expect(server.posts).toHaveLength(1))
    server.postGate.resolve(httpResponse(500, { message: 'boom' }))
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.cancel }))
    fireEvent.click(await screen.findByRole('button', { name: deCommon.discardChanges.confirm }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(await screen.findByRole('button', { name: deCustomers.list.addCustomer }))

    await screen.findByRole('dialog')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
