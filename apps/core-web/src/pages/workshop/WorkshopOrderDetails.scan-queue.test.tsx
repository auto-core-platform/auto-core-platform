import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { workshopKeys } from '@/api/workshop'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import deErrors from '../../../../../locales/de/errors.json'
import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { WorkshopOrderDetails } from './WorkshopOrderDetails'

registerGermanUiForTests()

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn(), info: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

type Line = Record<string, unknown> & { id?: string; itemNo: string; qty: number }
type Task = { id: string; title: string; status: string; done: boolean; lineItemsVersion: number; lineItems: Line[] }

const copy = deWorkshop.taskLineEditor
const text = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((result, [key, value]) => result.replace(`{{${key}}}`, value), template)

const line = (id: string, itemNo: string): Line => ({ id, type: 'PART', itemNo, description: itemNo, qty: 1, unitPrice: 5 })
const part = (number: string) => ({ id: `c-${number}`, catalogItemId: null, supplierPartNumber: number, oemNumber: null, description: `Teil ${number}`, brand: null, retailPrice: 9 })

/** The server: one order with two tasks, and a search that answers when a test lets it. */
function createServer() {
  const tasks: Task[] = ['Bremsen', 'Service'].map((title, index) => ({
    id: `task-${index + 1}`, title, status: 'IN_PROGRESS', done: false, lineItemsVersion: 1, lineItems: [line(`line-${index + 1}`, `OLD-${index + 1}`)],
  }))
  const server = {
    tasks,
    status: 'IN_PROGRESS',
    hits: {} as Record<string, string[]>,
    failing: new Set<string>(),
    /** Searches for these texts wait for their promise. */
    held: {} as Record<string, Promise<void>>,
    refuseSaves: false,
    order: () => ({
      id: 'wo-1', order_number: 'WO-2026-0001', purpose: 'CUSTOMER_REPAIR', status: server.status,
      customer_id: 'cust-1', customer: { id: 'cust-1', first_name: 'Eva', last_name: 'Muster', type: 'PRIVATE' },
      vehicle_id: 'veh-1', vehicle: { id: 'veh-1', make: 'Testa', model: 'Uno', plate: 'W-1' },
      reportedIssue: '', notes: '', invoice: null, tasks: structuredClone(server.tasks), createdAt: '2026-01-15T10:30:00Z',
    }),
  }
  let nextLine = 100
  const search = async (url: URL) => {
    const query = url.searchParams.get('q')!.toUpperCase()
    await server.held[query]
    if (server.failing.has(query)) return new Response('{}', { status: 503 })
    return Response.json({ labor: [], parts: (server.hits[query] ?? []).map(part), meta: {} })
  }
  const save = (taskId: string, body: { items: Line[]; expectedLineItemsVersion: number }) => {
    const task = server.tasks.find(({ id }) => id === taskId)
    if (!task) return Response.json({ statusCode: 404, code: 'HTTP_404', message: 'Not found' }, { status: 404 })
    if (server.refuseSaves) return new Response('{}', { status: 500 })
    if (body.expectedLineItemsVersion !== task.lineItemsVersion) return new Response('{}', { status: 409 })
    task.lineItems = body.items.map((item) => ({ ...item, id: item.id ?? `line-${nextLine++}` }))
    task.lineItemsVersion += 1
    return Response.json(server.order())
  }
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost')
    const lines = url.pathname.match(/\/tasks\/([^/]+)\/line-items$/)
    if (lines) return save(lines[1], JSON.parse(String(init?.body)))
    if (url.pathname.endsWith('/catalog/search')) return search(url)
    if (url.pathname.endsWith('/workshop/orders/wo-1')) return Response.json(server.order())
    // Nothing else on the page matters here.
    return new Response('{}', { status: 404 })
  })
  return server
}

let server: ReturnType<typeof createServer>
let client: QueryClient

const itemsOf = (index: number) => server.tasks[index].lineItems.map(({ itemNo, qty }) => `${qty} ${itemNo}`)
const toggle = (title: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${title}\\b`) }))
const field = () => screen.getByRole('combobox', { name: copy.searchPlaceholder })
const scan = (number: string) => {
  fireEvent.change(field(), { target: { value: number } })
  fireEvent.keyDown(field(), { key: 'Enter' })
}
const finishButton = () => screen.findByTestId('workshop-order-finish')
const finishDialog = () => screen.queryByRole('alertdialog')
const mark = (index: number) => screen.queryByTestId(`task-open-scans-task-${index}`)

/** Lets a held search answer. */
function hold(number: string) {
  let release!: () => void
  server.held[number] = new Promise((resolve) => (release = resolve))
  return () => act(async () => release())
}

async function openPage() {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/workshop/orders/wo-1']}>
        <Routes>
          <Route path="/workshop/orders/:id" element={<WorkshopOrderDetails />} />
        </Routes>
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByRole('button', { name: /^Bremsen/ })
  toggle('Bremsen')
}

describe('scans on the order page (AUT-4056)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    server = createServer()
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('adds two scans in a row as one line each, in their order, also when the task is closed meanwhile', async () => {
    server.hits = { 'AB-1001': ['AB-1001'], 'AB-1002': ['AB-1002'] }
    const answerFirst = hold('AB-1001')
    await openPage()
    scan('AB-1001')
    scan('AB-1002')
    toggle('Service')
    await answerFirst()
    await waitFor(() => expect(itemsOf(0)).toEqual(['1 OLD-1', '1 AB-1001', '1 AB-1002']))
    expect(itemsOf(1)).toEqual(['1 OLD-2'])
    expect(mark(1)).toBeNull()
  })

  it('adds up two scans of the same part on one line', async () => {
    server.hits = { 'AB-1001': ['AB-1001'] }
    await openPage()
    scan('AB-1001')
    scan('AB-1001')
    await waitFor(() => expect(itemsOf(0)).toEqual(['1 OLD-1', '2 AB-1001']))
  })

  it('keeps several hits and no hit through closing and opening the task, and marks its row', async () => {
    server.hits = { 'AB-1001': ['AB-1001-A', 'AB-1001-B'] }
    await openPage()
    scan('AB-1001')
    scan('ZZ-9999')
    // The last one comes back into the empty field, the one before stays in the list.
    await waitFor(() => expect(field()).toHaveValue('ZZ-9999'))
    expect(screen.getByText(text(copy.scan.choose, { text: 'AB-1001' }))).toBeInTheDocument()

    toggle('Service')
    expect(mark(1)).toHaveTextContent('2 Scans offen')
    expect(field()).toHaveValue('')

    toggle('Bremsen')
    const list = within(screen.getByRole('list', { name: copy.scan.list }))
    expect(list.getByText(text(copy.scan.choose, { text: 'AB-1001' }))).toBeInTheDocument()
    expect(list.getByText(text(copy.scan.none, { text: 'ZZ-9999' }))).toBeInTheDocument()
    expect(mark(1)).toBeNull()
    expect(itemsOf(0)).toEqual(['1 OLD-1'])
  })

  it('keeps an edit made between the scan and its late hit', async () => {
    server.hits = { 'AB-1001': ['AB-1001'] }
    const answer = hold('AB-1001')
    await openPage()
    scan('AB-1001')
    toggle('Service')
    toggle('Bremsen')
    const qty = screen.getByLabelText(text(copy.quantityAria, { name: 'OLD-1' }))
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.blur(qty)
    toggle('Service')
    await answer()
    await waitFor(() => expect(itemsOf(0)).toEqual(['3 OLD-1', '1 AB-1001']))
  })

  it('offers a failed search and a refused save again', async () => {
    server.hits = { 'AB-1001': ['AB-1001'], 'AB-1002': ['AB-1002'] }
    server.failing.add('AB-1001')
    server.refuseSaves = true
    await openPage()
    scan('AB-1001')
    scan('AB-1002')
    const retry = (number: string) => screen.findByRole('button', { name: `${copy.searchRetry}: ${number}` })
    await retry('AB-1001')
    await screen.findByText(text(copy.scan.unsaved, { text: 'AB-1002' }))

    server.failing.clear()
    server.refuseSaves = false
    fireEvent.click(await retry('AB-1001'))
    await waitFor(() => expect(itemsOf(0)).toEqual(['1 OLD-1', '1 AB-1001']))
    fireEvent.click(await retry('AB-1002'))
    await waitFor(() => expect(itemsOf(0)).toEqual(['1 OLD-1', '1 AB-1001', '1 AB-1002']))
    expect(screen.queryByRole('list', { name: copy.scan.list })).toBeNull()
  })

  it('gives back every scan when the saves of several fail together', async () => {
    server.hits = { 'AB-1001': ['AB-1001'], 'AB-1002': ['AB-1002'] }
    server.refuseSaves = true
    await openPage()
    scan('AB-1001')
    scan('AB-1002')
    for (const number of ['AB-1001', 'AB-1002']) await screen.findByText(text(copy.scan.unsaved, { text: number }))
    // No line looks as if it were on the order.
    expect(screen.queryByLabelText(text(copy.quantityAria, { name: 'Teil AB-1001' }))).toBeNull()
  })

  it.each([
    ['the order is locked', () => (server.status = 'INVOICED'), () => screen.findByText(text(copy.scan.locked, { text: 'AB-1001' }))],
    [
      'the task is deleted',
      () => server.tasks.shift(),
      () => waitFor(() => expect(toast.error).toHaveBeenCalledWith(text(copy.scan.taskGone, { text: 'AB-1001' }))),
    ],
  ])('does not drop a hit silently when %s meanwhile', async (_case, change, isTold) => {
    server.hits = { 'AB-1001': ['AB-1001'] }
    const answer = hold('AB-1001')
    await openPage()
    scan('AB-1001')
    change()
    await act(() => client.refetchQueries({ queryKey: workshopKeys.order('wo-1'), exact: true }))
    await waitFor(() => expect(screen.queryByRole('combobox', { name: copy.searchPlaceholder })).toBeNull())
    await answer()
    await isTold()
    expect(server.tasks.flatMap(({ lineItems }) => lineItems.map(({ itemNo }) => itemNo))).not.toContain('AB-1001')
  })

  it('removes a task a colleague deleted, after saying it was not found (AUT-4067)', async () => {
    await openPage()
    server.tasks.shift()
    const qty = screen.getByLabelText(text(copy.quantityAria, { name: 'OLD-1' }))
    fireEvent.change(qty, { target: { value: '3' } })
    fireEvent.blur(qty)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes.HTTP_404))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Bremsen/ })).toBeNull())
    expect(screen.getByRole('button', { name: /^Service\b/ })).toBeInTheDocument()
  })

  it('waits with the finish for a scan and leads to it when it needs the user', async () => {
    const answer = hold('ZZ-9999')
    await openPage()
    scan('ZZ-9999')
    toggle('Service')
    fireEvent.click(await finishButton())
    await answer()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text(deWorkshop.orderPage.finish.openScan, { text: 'ZZ-9999' })))
    expect(finishDialog()).toBeNull()
    await waitFor(() => expect(screen.getByText(text(copy.scan.none, { text: 'ZZ-9999' })).closest('li')).toHaveFocus())
  })

  it('opens the finish dialog with the line of a scan that was still searching', async () => {
    server.hits = { 'AB-1001': ['AB-1001'] }
    const answer = hold('AB-1001')
    await openPage()
    scan('AB-1001')
    fireEvent.click(await finishButton())
    await answer()
    const dialog = within(await screen.findByRole('alertdialog'))
    expect(itemsOf(0)).toEqual(['1 OLD-1', '1 AB-1001'])
    // The shell keeps an open dialog for the next test.
    fireEvent.click(dialog.getByRole('button', { name: deWorkshop.orderDetail.cancel }))
  })

  it('does not finish over a position that is picked but not added, by button or by the status of the last task', async () => {
    server.tasks[1].status = 'DONE'
    await openPage()
    fireEvent.change(field(), { target: { value: 'Klemme' } })
    fireEvent.click(await screen.findByRole('option', { name: /Klemme.*Teil/ }))
    const qty = await screen.findByLabelText(copy.newQtyAria)

    fireEvent.click(await finishButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deWorkshop.orderPage.finish.picked))
    await waitFor(() => expect(qty).toHaveFocus())

    toast.error.mockClear()
    fireEvent.click(screen.getByTestId('task-status-picker-task-1'))
    fireEvent.click(await screen.findByRole('option', { name: 'Erledigt' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deWorkshop.orderPage.finish.picked))
    expect(finishDialog()).toBeNull()
  })

  it('hides the entry field of a finished task behind a button that puts the cursor into it (AUT-4962)', async () => {
    server.tasks[0].status = 'DONE'
    await openPage()
    const add = await screen.findByRole('button', { name: copy.addLine })
    expect(screen.queryByRole('combobox', { name: copy.searchPlaceholder })).toBeNull()
    fireEvent.click(add)
    await waitFor(() => expect(field()).toHaveFocus())
    expect(screen.queryByRole('button', { name: copy.addLine })).toBeNull()
  })

  /** The page reads the order again after the task was finished, here or by somebody else. */
  const finishTask = () =>
    act(async () => {
      server.tasks[0].status = 'DONE'
      await client.invalidateQueries()
    })

  it('shows the entry field of a finished task while a scan is open (AUT-4962)', async () => {
    await openPage()
    scan('ZZ-9999')
    await waitFor(() => expect(field()).toHaveValue('ZZ-9999'))
    toggle('Service')
    await finishTask()
    toggle('Bremsen')
    expect(field()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.addLine })).toBeNull()
  })

  it('shows the entry field again once the finished task is set back to open (AUT-4962)', async () => {
    server.tasks[0].status = 'DONE'
    await openPage()
    await screen.findByRole('button', { name: copy.addLine })
    await act(async () => {
      server.tasks[0].status = 'IN_PROGRESS'
      await client.invalidateQueries()
    })
    await waitFor(() => expect(field()).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: copy.addLine })).toBeNull()
  })

  it('keeps a typed text when the task is set to finished (AUT-4962)', async () => {
    await openPage()
    fireEvent.change(field(), { target: { value: 'Klemme' } })
    await finishTask()
    await waitFor(() => expect(screen.getByTestId('task-status-picker-task-1')).toHaveTextContent('Erledigt'))
    expect(field()).toHaveValue('Klemme')
  })
})
