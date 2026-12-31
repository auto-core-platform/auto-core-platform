import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { billableOrdersKey } from '@/api/invoice-backlog'
import type { SalesOrder } from '@/api/types'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { deInventory } from '@/test/de-inventory'
import { deSales } from '@/test/de-sales'
import deErrors from '../../../../../locales/de/errors.json'
import { SalesOrderDeliveryCard } from './SalesOrderDeliveryCard'
import { SalesOrderDeliveryReturnDialog } from './SalesOrderDeliveryReturnDialog'
import { useSalesOrderDeliveryReturn } from './useSalesOrderDeliveryReturn'

const auth = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const T = deSales.orders.detail.deliveryReturn
const Q = deInventory.quantityField

const part = {
  id: 'line-1',
  sales_order_item_id: 'item-1',
  description: 'Ölfilter',
  part_number: 'OF-1025',
  unit: 'pcs',
  quantity: '4.000',
  returned_quantity: '0.000',
  open_quantity: '4.000',
  open_net: '50.00',
  books_stock: true,
}
const fee = { ...part, id: 'line-2', description: 'Zustellung', part_number: null, unit: null, quantity: '1.000', open_quantity: '1.000', books_stock: false }

const orderWith = (lines: Record<string, unknown>[], offered = true) => ({
  id: 'so-1',
  order_number: 'SO-2026-0001',
  status: offered ? 'DELIVERED' : 'CANCELLED',
  items: [],
  delivery: {
    id: 'd-1',
    sales_order_id: 'so-1',
    delivery_number: 'LS-2026-000001',
    delivery_date: '2026-11-02',
    picked_up_by: null,
    lines,
    returns: [],
    open_net: '50.00',
    open_gross: '60.00',
    return_offered: offered,
  },
})
type TestOrder = ReturnType<typeof orderWith>

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
const refusal = (code: string, status = 409) => () => json({ statusCode: status, code, message: code }, status)
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const BINS = [
  { id: 'wh', code: 'WH-1', name: 'Lager', type: 'warehouse', parent_id: null },
  { id: 'bin-1', code: 'A-01', name: 'Fach 1', type: 'bin', parent_id: 'wh' },
]

type Sent = { url: string; key: string | null; body: Record<string, unknown> }
let server: { order: TestOrder; returns: (() => Response | Promise<Response>)[]; bins: () => Response }
let sent: Sent[]

beforeEach(() => {
  auth.role = 'SALES'
  sent = []
  server = { order: orderWith([part]), returns: [], bins: () => json(BINS) }
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path.endsWith('/delivery/returns')) {
      sent.push({ url: path, key: new Headers(init?.headers).get('Idempotency-Key'), body: JSON.parse(String(init?.body)) })
      return (server.returns.shift() ?? (() => json(server.order.delivery, 201)))()
    }
    if (path.endsWith('/delivery/return-bins')) return server.bins()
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
  const deliveryReturn = useSalesOrderDeliveryReturn(order, held)
  return (
    <>
      <SalesOrderDeliveryCard delivery={order.delivery!} deliveryReturn={deliveryReturn} />
      <SalesOrderDeliveryReturnDialog deliveryReturn={deliveryReturn} />
      <Palette />
    </>
  )
}

function show(order: TestOrder = server.order, held = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (shown: TestOrder) => (
    <QueryClientProvider client={client}>
      <Page order={shown as unknown as SalesOrder} held={held} />
    </QueryClientProvider>
  )
  const { rerender } = render(page(order))
  return { client, reload: (next: TestOrder) => rerender(page(next)) }
}

type OpenDialog = ReturnType<typeof within>
const open = async (): Promise<OpenDialog> => {
  fireEvent.click(screen.getByRole('button', { name: T.action }))
  return within(await screen.findByRole('dialog'))
}
const quantity = (dialog: OpenDialog) => dialog.getByRole('textbox', { name: T.quantity })
const reason = (dialog: OpenDialog) => dialog.getByRole('textbox', { name: T.reason })
const bin = (dialog: OpenDialog) => dialog.getByRole('combobox', { name: T.bin })
const submit = (dialog: OpenDialog) => dialog.getByRole('button', { name: T.submit })
const resend = (dialog: OpenDialog) => dialog.getByRole('button', { name: T.resend })
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
const chooseBin = async (dialog: OpenDialog) => {
  await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/api/sales-orders/so-1/delivery/return-bins'))
  fireEvent.click(bin(dialog))
  fireEvent.click(await screen.findByRole('option', { name: /A-01/ }))
}
/** Opens the dialog and fills in one of four pieces, the bin and a reason. */
const filled = async () => {
  const dialog = await open()
  await chooseBin(dialog)
  type(quantity(dialog), '1')
  type(reason(dialog), ' Falsches Teil ')
  return dialog
}
const BODY = { delivery_line_id: 'line-1', quantity: 1, reason: 'Falsches Teil', location_id: 'bin-1' }
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const paletteEntry = () => screen.queryByTestId('palette-salesOrder.returnDelivery')

const expectLocked = (dialog: OpenDialog) => {
  expect(dialog.getByRole('status')).toHaveTextContent(T.unclear)
  for (const field of [quantity(dialog), bin(dialog), reason(dialog)]) expect(field).toBeDisabled()
  expect(quantity(dialog)).toHaveValue('1')
  expect(reason(dialog)).toHaveValue('Falsches Teil')
  expect(resend(dialog)).toBeEnabled()
}

describe('"Rückgabe" before billing (AUT-4534)', () => {
  it('sends line, quantity, bin and reason with a key, and the next return gets a new key', async () => {
    const { client } = show()
    client.setQueryData(billableOrdersKey, { total: 0 })
    fireEvent.click(submit(await filled()))
    await closed()
    expect(toast.success).toHaveBeenCalledWith(T.done)
    expect(sent).toEqual([{ url: '/api/sales-orders/so-1/delivery/returns', key: expect.any(String), body: BODY }])
    expect(client.getQueryState(billableOrdersKey)?.isInvalidated).toBe(true)

    fireEvent.click(submit(await filled()))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].key).not.toBe(sent[0].key)
  })

  it.each([
    ['is lost', lost],
    ['is a 502', () => json({}, 502)],
    ['is a 409 that can hide a commit', refusal('SALES_DELIVERY_RETURN_CONCURRENT')],
  ])('WHEN the answer %s THEN the values are locked and the same request is sent again, also after closing', async (_name, answer) => {
    server.returns = [answer, answer]
    show()
    let dialog = await filled()
    fireEvent.click(submit(dialog))
    await dialog.findByRole('status')
    await waitFor(() => expectLocked(dialog))

    fireEvent.click(resend(dialog))
    await waitFor(() => expect(sent).toHaveLength(2))
    await waitFor(() => expectLocked(dialog))
    fireEvent.click(dialog.getByRole('button', { name: T.back }))
    await closed()

    dialog = await open()
    expectLocked(dialog)
    fireEvent.click(resend(dialog))
    await closed()
    expect(sent).toHaveLength(3)
    expect(sent[0].body).toEqual(BODY)
    expect(sent[1]).toEqual(sent[0])
    expect(sent[2]).toEqual(sent[0])
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('WHEN the reloaded order already has less open than was sent THEN the request can still be sent again', async () => {
    server.returns = [lost]
    const { reload } = show()
    let dialog = await open()
    await chooseBin(dialog)
    type(quantity(dialog), '3')
    type(reason(dialog), 'Zu viel bestellt')
    fireEvent.click(submit(dialog))
    await dialog.findByRole('status')
    await waitFor(() => expect(resend(dialog)).toBeEnabled())
    fireEvent.click(dialog.getByRole('button', { name: T.back }))
    await closed()

    reload(orderWith([{ ...part, returned_quantity: '3.000', open_quantity: '1.000' }]))
    dialog = await open()
    expect(quantity(dialog)).toHaveValue('3')
    fireEvent.click(resend(dialog))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual(sent[0])
  })

  it('WHEN too much is refused after a lost answer THEN the new maximum shows and only a new click sends it, with a new key', async () => {
    server.returns = [lost, refusal('SALES_DELIVERY_RETURN_EXCEEDED')]
    show()
    const dialog = await filled()
    type(quantity(dialog), '4')
    fireEvent.click(submit(dialog))
    await dialog.findByRole('status')
    await waitFor(() => expect(resend(dialog)).toBeEnabled())

    server.order = orderWith([{ ...part, returned_quantity: '2.000', open_quantity: '2.000' }])
    fireEvent.click(resend(dialog))
    expect(await dialog.findByRole('alert')).toHaveTextContent(T.changed)
    await waitFor(() => expect(submit(dialog)).toBeEnabled())
    expect(dialog.queryByRole('status')).toBeNull()
    expect(quantity(dialog)).toBeEnabled()
    expect(quantity(dialog)).toHaveValue('2')
    expect(dialog.getByText(T.alreadyReturned.replace('{{quantity}}', '2 Stk.'))).toBeInTheDocument()
    expect(sent).toHaveLength(2)

    fireEvent.click(submit(dialog))
    await waitFor(() => expect(sent).toHaveLength(3))
    expect(sent[1].key).toBe(sent[0].key)
    expect(sent[2].key).not.toBe(sent[0].key)
    expect(sent[2].body).toMatchObject({ quantity: 2, location_id: 'bin-1', reason: 'Falsches Teil' })
  })

  it.each([
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [429, 'TOO_MANY_REQUESTS'],
    [409, 'SALES_DELIVERY_RETURN_CONCURRENT'],
  ])('WHEN a %s %s follows a lost answer THEN the request stays held with its key', async (status, code) => {
    server.returns = [lost, refusal(code, status)]
    show()
    const dialog = await filled()
    fireEvent.click(submit(dialog))
    await dialog.findByRole('status')
    await waitFor(() => expect(resend(dialog)).toBeEnabled())
    fireEvent.click(resend(dialog))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    await waitFor(() => expectLocked(dialog))
    fireEvent.click(resend(dialog))
    await closed()
    expect(sent[1]).toEqual(sent[0])
    expect(sent[2]).toEqual(sent[0])
  })

  it('WHEN the first answer is a 403 THEN nothing is held and the values stay editable', async () => {
    server.returns = [() => json({ statusCode: 403, message: 'no' }, 403)]
    show()
    const dialog = await filled()
    fireEvent.click(submit(dialog))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await waitFor(() => expect(quantity(dialog)).toBeEnabled())
    expect(dialog.queryByRole('status')).toBeNull()
    fireEvent.click(submit(dialog))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].key).not.toBe(sent[0].key)
  })

  it('WHEN the server knows the key with other values THEN the dialog closes, says so and holds nothing', async () => {
    server.returns = [lost, refusal('IDEMPOTENCY_KEY_REUSED')]
    show()
    const dialog = await filled()
    fireEvent.click(submit(dialog))
    await dialog.findByRole('status')
    await waitFor(() => expect(resend(dialog)).toBeEnabled())
    fireEvent.click(resend(dialog))
    await closed()
    expect(toast.info).toHaveBeenCalledWith(T.alreadyBooked)
    expect(quantity(await open())).toBeEnabled()
  })

  it.each([
    ['nothing may be returned any more', 'SALES_DELIVERY_NOT_RETURNABLE'],
    ['a colleague already returned everything', 'SALES_DELIVERY_FULLY_RETURNED'],
    ['nothing is open any more', 'SALES_DELIVERY_RETURN_EXCEEDED'],
  ] as const)('WHEN %s THEN the dialog closes with a message', async (_name, code) => {
    server.returns = [() => json({ statusCode: 409, code, message: code, params: { remaining: '0' } }, 409)]
    show()
    const dialog = await filled()
    server.order = orderWith([{ ...part, returned_quantity: '4.000', open_quantity: '0.000' }], false)
    fireEvent.click(submit(dialog))
    await closed()
    expect(toast.error).toHaveBeenCalledWith(deErrors.codes[code].replace('{{remaining}}', '0'))
  })

  it.each([
    ['0', 'pcs', Q.minOne],
    ['5', 'pcs', T.maxOpen.replace('{{max}}', '4 Stk.')],
    ['1,5', 'pcs', Q.notWhole],
    ['', 'pcs', Q.required],
    ['4,5', 'l', T.maxOpen.replace('{{max}}', '4 l')],
  ])('WHEN "%s" %s is typed THEN the button says why it is blocked', async (text, unit, message) => {
    show(orderWith([{ ...part, unit }]))
    const dialog = await filled()
    type(quantity(dialog), text)
    expect(submit(dialog)).toBeDisabled()
    expect(submit(dialog)).toHaveAccessibleDescription(message)
  })

  it('takes a part of a litre', async () => {
    show(orderWith([{ ...part, unit: 'l' }]))
    const dialog = await filled()
    type(quantity(dialog), '1,5')
    fireEvent.click(submit(dialog))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].body.quantity).toBe(1.5)
  })

  it('asks for the bin, which is never preselected, and then for the reason', async () => {
    show()
    const dialog = await open()
    expect(quantity(dialog)).toHaveValue('4')
    expect(bin(dialog)).toHaveTextContent(T.binPlaceholder)
    expect(submit(dialog)).toHaveAccessibleDescription(T.binRequired)
    await chooseBin(dialog)
    expect(submit(dialog)).toHaveAccessibleDescription(T.reasonRequired)
    type(reason(dialog), '   ')
    expect(submit(dialog)).toBeDisabled()
    type(reason(dialog), 'Defekt')
    expect(submit(dialog)).toBeEnabled()
  })

  it('WHEN the bins cannot be loaded THEN the button says so', async () => {
    server.bins = () => json({ message: 'boom' }, 500)
    show()
    const dialog = await open()
    await waitFor(() => expect(submit(dialog)).toHaveAccessibleDescription(T.binsFailed))
  })

  it('WHEN another line is chosen THEN its quantity shows, and a line without stock asks for and sends no bin', async () => {
    show(orderWith([part, fee]))
    const dialog = await filled()
    fireEvent.change(dialog.getByRole('combobox', { name: T.line }), { target: { value: 'line-2' } })
    expect(quantity(dialog)).toHaveValue('1')
    expect(dialog.queryByRole('combobox', { name: T.bin })).toBeNull()
    type(quantity(dialog), '0,5')
    fireEvent.click(submit(dialog))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].body).toEqual({ delivery_line_id: 'line-2', quantity: 0.5, reason: 'Falsches Teil' })
  })

  it('says that the order is cancelled only when this return empties the delivery', async () => {
    show()
    const dialog = await open()
    expect(dialog.getByText(T.cancelsOrder)).toBeInTheDocument()
    type(quantity(dialog), '3')
    expect(dialog.queryByText(T.cancelsOrder)).toBeNull()
  })

  it('is offered in Cmd+K, opens the same dialog there, and is gone while the dialog is open', async () => {
    show()
    fireEvent.click(paletteEntry()!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(paletteEntry()).toBeNull()
  })

  it.each([
    ['the server does not offer it', false, false, 'SALES'],
    ['another step runs', true, true, 'SALES'],
    ['the member may not invoice', true, false, 'ACCOUNTING'],
  ] as const)('WHEN %s THEN Cmd+K does not offer it', (_name, offered, held, role) => {
    auth.role = role
    show(orderWith([part], offered), held)
    expect(paletteEntry()).toBeNull()
  })
})
