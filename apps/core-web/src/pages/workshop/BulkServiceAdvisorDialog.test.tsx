import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BulkServiceAdvisorDialog } from './BulkServiceAdvisorDialog'

registerGermanUiForTests()

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const copy = deWorkshop.serviceAdvisor.bulk
const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response
const orders = [
  { id: 'o1', orderNo: 'WO-1', serviceAdvisorId: 'e9' },
  { id: 'o2', orderNo: 'WO-2', serviceAdvisorId: null },
]
const employees = [
  { id: 'e1', name: 'Eva Annahme', role: 'SERVICE_ADVISOR', isActive: true },
  { id: 'e9', name: 'Karl Frueher', role: 'SERVICE_ADVISOR', isActive: false },
]

let posts: unknown[]
let answer: () => Response | Promise<Response>

beforeEach(() => {
  vi.clearAllMocks()
  posts = []
  answer = () => http(200, { changed: 2, unchanged: 0, failed: [] })
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    if (String(url).startsWith('/api/employees')) return http(200, { data: employees, meta: { total: 2, page: 1, limit: 100, totalPages: 1 } })
    if (String(url) === '/api/workshop/orders/service-advisor/bulk') {
      posts.push(JSON.parse(String(init?.body)))
      return answer()
    }
    throw new Error(`Unexpected request: ${String(url)}`)
  })
})

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const callbacks = { onClose: vi.fn(), onSaved: vi.fn() }
  render(
    <QueryClientProvider client={client}>
      <BulkServiceAdvisorDialog orders={orders} {...callbacks} />
    </QueryClientProvider>,
  )
  return callbacks
}

const submit = () => screen.getByRole('button', { name: copy.submit })

async function choose(name: string) {
  await screen.findByText(copy.reasons.personMissing)
  const select = screen.getByRole('combobox', { name: copy.person })
  select.focus()
  fireEvent.keyDown(select, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name }))
}

describe('BulkServiceAdvisorDialog (AUT-4906)', () => {
  it('needs a person, and says so under the disabled button', async () => {
    renderDialog()
    expect(await screen.findByText(copy.reasons.personMissing)).toBeInTheDocument()
    expect(submit()).toBeDisabled()
    expect(submit()).toHaveAccessibleDescription(copy.reasons.personMissing)
    expect(screen.getByRole('combobox', { name: copy.person })).toHaveAttribute('aria-required', 'true')
  })

  it('sends the advisor each order had when the dialog opened, and closes', async () => {
    const { onClose, onSaved } = renderDialog()
    await choose('Eva Annahme')
    fireEvent.click(submit())

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(posts).toEqual([
      {
        orders: [
          { id: 'o1', expectedServiceAdvisorId: 'e9' },
          { id: 'o2', expectedServiceAdvisorId: null },
        ],
        serviceAdvisorId: 'e1',
      },
    ])
    expect(onSaved).toHaveBeenCalledWith([])
    expect(toast.success).toHaveBeenCalledWith('2 Aufträge übergeben')
  })

  it('lists refused orders with their reason, counts one that already had the advisor, and stays open', async () => {
    answer = () =>
      http(200, { changed: 0, unchanged: 1, failed: [{ orderId: 'o2', orderNumber: 'WO-2', code: 'WORKSHOP_ORDER_ALREADY_INVOICED' }] })
    const { onClose, onSaved } = renderDialog()
    await choose('Eva Annahme')
    fireEvent.click(submit())

    expect(await screen.findByText('1 Auftrag übergeben')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('WO-2: ')
    expect(screen.getByRole('alert')).not.toHaveTextContent('WO-1')
    expect(onSaved).toHaveBeenCalledWith(['o2'])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('stays open while the request runs', async () => {
    let finish: (response: Response) => void = () => {}
    answer = () => new Promise<Response>((resolve) => (finish = resolve))
    const { onClose } = renderDialog()
    await choose('Eva Annahme')
    fireEvent.click(submit())
    await waitFor(() => expect(posts).toHaveLength(1))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    finish(http(200, { changed: 2, unchanged: 0, failed: [] }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })
})
