import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { billableOrdersKey } from '@/api/invoice-backlog'
import { salesOrderKeys } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { triggerBlobDownload } from '@/lib/download'
import deErrors from '../../../../../locales/de/errors.json'
import { deCustomers } from '@/test/de-customers'
import { deSales } from '@/test/de-sales'
import { registerOrderFlush } from './sales-order-edit-flush'
import { SalesOrderHandOverDialog } from './SalesOrderHandOverDialog'
import { useSalesOrderHandOver } from './useSalesOrderHandOver'

const auth = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'OWNER' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeRole: auth.role } }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const T = deSales.orders.detail.handOver
const LOADED = '2026-11-02T08:00:00.000Z'
const NEWER = '2026-11-02T08:05:00.000Z'

const baseOrder = {
  id: 'so-1',
  order_number: 'SO-2026-0001',
  status: 'CONFIRMED',
  updatedAt: LOADED,
  handover_offered: true,
  customer: { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', block_level: 'NONE' },
  bill_to_customer: null,
  items: [{ id: 'l1', catalog_item_id: 'part-1', description: 'Ölfilter', quantity: '4', unit_price: '12.50', total: '50.00', tax_rate: 20 }],
  invoice: null,
}
const delivery = { id: 'd-1', sales_order_id: 'so-1', delivery_number: 'LS-2026-000001', delivery_date: '2026-11-02', picked_up_by: null }

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body, blob: async () => new Blob(['pdf']) }) as Response
const refusal = (code: string, status = 409) => () => json({ statusCode: status, code, message: code }, status)

type Sent = { key: string | null; body: Record<string, unknown> }
let server: { order: Record<string, unknown>; handOver: (() => Response | Promise<Response>)[]; print: () => Response }
let sent: Sent[]

beforeEach(() => {
  auth.role = 'SALES'
  sent = []
  server = { order: { ...baseOrder }, handOver: [], print: () => json({}) }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path.endsWith('/hand-over')) {
      sent.push({ key: new Headers(init?.headers).get('Idempotency-Key'), body: JSON.parse(String(init?.body)) })
      return (server.handOver.shift() ?? (() => json(delivery, 201)))()
    }
    if (path.endsWith('/document/delivery-note')) return server.print()
    return json(server.order)
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Palette() {
  const actions = useCurrentRecordActions({ entity: 'sales_order', id: 'so-1' })
  return actions.map((item) => (
    <button key={item.id} type="button" data-testid={`palette-${item.id}`} onClick={() => item.onSelect?.()}>
      {item.id}
    </button>
  ))
}

function Page({ order, held }: { order: SalesOrder; held: boolean }) {
  const handOver = useSalesOrderHandOver(order, held)
  return (
    <>
      <RegistryActionButton action={handOver.action} record={handOver.record} runContext={handOver.context} access={handOver.access} loading={handOver.opening} disabled={held} />
      <SalesOrderHandOverDialog handOver={handOver} />
      <Palette />
    </>
  )
}

function show(overrides: Record<string, unknown> = {}, held = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <Page order={{ ...baseOrder, ...overrides } as unknown as SalesOrder} held={held} />
    </QueryClientProvider>,
  )
  return client
}

const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: T.action }))
  return within(await screen.findByRole('dialog'))
}
const submit = (dialog: Awaited<ReturnType<typeof open>>) => dialog.getByRole('button', { name: T.submit })
const paletteEntry = () => screen.queryByTestId('palette-salesOrder.handOver')

describe('"Übergeben" (AUT-4530)', () => {
  it('shows lines and amounts, books the handover and downloads the numbered note', async () => {
    show()
    const dialog = await open()
    expect(dialog.getByRole('list', { name: T.lines })).toHaveTextContent('Ölfilter')
    expect(dialog.getByText(/60,00/)).toBeInTheDocument()

    fireEvent.change(dialog.getByRole('textbox', { name: T.pickedUpBy }), { target: { value: ' Max Muster ' } })
    fireEvent.click(submit(dialog))

    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'delivery-note-LS-2026-000001.pdf'))
    expect(sent).toEqual([{ key: expect.any(String), body: { picked_up_by: 'Max Muster', expectedUpdatedAt: LOADED } }])
    expect(toast.success).toHaveBeenCalledWith(T.done.replace('{{number}}', 'LS-2026-000001'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('WHEN a line was just edited THEN it is saved first and the new version of the order is sent', async () => {
    const unregister = registerOrderFlush('so-1', async () => {
      server.order = { ...server.order, updatedAt: NEWER }
      return true
    })
    show()
    fireEvent.click(submit(await open()))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].body.expectedUpdatedAt).toBe(NEWER)
    unregister()
  })

  it('WHEN the lines cannot be saved THEN nothing opens', async () => {
    const flush = vi.fn(async () => false)
    const unregister = registerOrderFlush('so-1', flush)
    show()
    fireEvent.click(screen.getByRole('button', { name: T.action }))
    await waitFor(() => expect(flush).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('button', { name: T.action })).toBeEnabled())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    unregister()
  })

  it.each([
    ['not offered any more', { handover_offered: false }, deErrors.codes.SALES_ORDER_HANDOVER_NOT_POSSIBLE],
    ['handed over meanwhile', { handover_offered: false, status: 'DELIVERED' }, deErrors.codes.SALES_ORDER_ALREADY_DELIVERED],
  ])('WHEN the order is %s THEN a message says so and nothing opens', async (_name, overrides, message) => {
    server.order = { ...server.order, ...overrides }
    show()
    fireEvent.click(screen.getByRole('button', { name: T.action }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('WHEN the order was changed meanwhile THEN the new lines show and only a new click sends them', async () => {
    server.handOver = [refusal('SALES_ORDER_STALE')]
    show()
    const dialog = await open()
    server.order = { ...server.order, updatedAt: NEWER, items: [{ ...baseOrder.items[0], description: 'Luftfilter' }] }
    fireEvent.click(submit(dialog))

    expect(await dialog.findByRole('alert')).toHaveTextContent(T.changed)
    expect(dialog.getByText('Luftfilter')).toBeInTheDocument()
    await waitFor(() => expect(submit(dialog)).toBeEnabled())
    expect(sent).toHaveLength(1)

    fireEvent.click(submit(dialog))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].body.expectedUpdatedAt).toBe(NEWER)
  })

  it('WHEN the answer is lost THEN the next click sends the same key', async () => {
    server.handOver = [() => Promise.reject(new TypeError('Failed to fetch'))]
    show()
    const dialog = await open()
    fireEvent.click(submit(dialog))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await waitFor(() => expect(submit(dialog)).toBeEnabled())
    fireEvent.click(submit(dialog))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].key).toBe(sent[0].key)
  })

  it.each([
    ['SALES_ORDER_HAS_INVOICE', T.hasInvoice],
    ['SALES_ORDER_ALREADY_DELIVERED', deErrors.codes.SALES_ORDER_ALREADY_DELIVERED],
    ['SALES_ORDER_HANDOVER_NOT_POSSIBLE', deErrors.codes.SALES_ORDER_HANDOVER_NOT_POSSIBLE],
  ])('WHEN the server answers %s THEN the dialog closes with its message', async (code, message) => {
    server.handOver = [refusal(code)]
    show()
    fireEvent.click(submit(await open()))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('WHEN only the PDF fails THEN the handover stays done and the message says so', async () => {
    server.print = () => json({ message: 'boom' }, 500)
    show()
    fireEvent.click(submit(await open()))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(T.printFailed))
    expect(toast.success).toHaveBeenCalled()
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it.each([
    ['only what is in stock', true],
    ['everything', false],
  ])('WHEN %s is handed over THEN the order lists are outdated: %s', async (_name, split) => {
    const client = show()
    const listKey = salesOrderKeys.cursorList({} as Parameters<typeof salesOrderKeys.cursorList>[0])
    client.setQueryData(listKey, { pages: [{ data: [{ id: 'so-1', status: 'CONFIRMED' }] }], pageParams: [null] })
    client.setQueryData(billableOrdersKey, { total: 0 })
    const dialog = await open()
    if (split) fireEvent.click(dialog.getByRole('checkbox', { name: T.onlyInStock }))
    server.order = { ...server.order, status: 'DELIVERED' }
    fireEvent.click(submit(dialog))

    await waitFor(() => expect(client.getQueryData<{ pages: { data: { status: string }[] }[] }>(listKey)?.pages[0].data[0].status).toBe('DELIVERED'))
    await waitFor(() => expect(client.getQueryState(listKey)?.isInvalidated).toBe(split))
    expect(client.getQueryState(billableOrdersKey)?.isInvalidated).toBe(true)
    expect(sent[0].body.only_in_stock).toBe(split ? true : undefined)
  })

  it('WHEN the payer is blocked THEN sales cannot hand over and reads why', async () => {
    server.order = { ...server.order, bill_to_customer: { id: 'payer', block_level: 'INVOICING', block_reason: 'Offene Posten' } }
    show()
    const dialog = await open()
    expect(submit(dialog)).toBeDisabled()
    expect(submit(dialog)).toHaveAccessibleDescription(T.blockedOwnerOnly)
    expect(dialog.getByText('Offene Posten')).toBeInTheDocument()
  })

  it('WHEN the customer is blocked THEN the owner hands over with a reason', async () => {
    auth.role = 'OWNER'
    server.order = { ...server.order, customer: { ...baseOrder.customer, block_level: 'ALL' } }
    show()
    const dialog = await open()
    expect(submit(dialog)).toHaveAccessibleDescription(deSales.orders.block.overrideNeeded)
    fireEvent.click(dialog.getByRole('checkbox', { name: deCustomers.block.overrideCheckbox }))
    fireEvent.change(dialog.getByRole('textbox', { name: deCustomers.block.overrideReasonLabel }), { target: { value: 'Zahlung zugesagt' } })
    fireEvent.click(submit(dialog))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].body).toMatchObject({ overrideCustomerBlock: true, blockOverrideReason: 'Zahlung zugesagt' })
  })

  it('is offered in Cmd+K, opens the same dialog there, and is gone while the dialog is open', async () => {
    show()
    fireEvent.click(paletteEntry()!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(paletteEntry()).toBeNull()
  })

  it.each([
    ['the server does not offer it', { handover_offered: false }, false, 'SALES'],
    ['the lines are not stored yet', {}, true, 'SALES'],
    ['the member may not invoice', {}, false, 'ACCOUNTING'],
  ] as const)('WHEN %s THEN Cmd+K does not offer it', (_name, overrides, held, role) => {
    auth.role = role
    show(overrides, held)
    expect(paletteEntry()).toBeNull()
  })
})
