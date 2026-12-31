import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import type { WorkshopOrder } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { todayInputValue } from '@/lib/date-utils'
import { OpenFindingsBanner } from './OpenFindingsBanner'
import deWorkshop from '../../../../../locales/de/workshop.json'
import enWorkshop from '../../../../../locales/en/workshop.json'

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  role: 'SALES' as string,
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(mocks.role as FixtureRole) }
})

const copy = deWorkshop.phoneAnswer
const openCopy = deWorkshop.openFindings.banner.phoneAnswer
const LINE = { type: 'PART', item_no: 'BR-1', description: 'Bremsscheiben', quantity: 1, unit_price_cents: 10000 }
const FINDING = {
  proposal_id: 'p1',
  trace_id: 't1',
  status: 'PENDING',
  workshop_task_id: 'task-1',
  finding_text: 'Bremsscheiben verschlissen',
  media: [{ id: 'm1', mime_type: 'image/jpeg', caption: 'Scheibe', read_url: 'https://media.example/1.jpg' }],
  summary: null,
  proposed_line_items: [LINE],
  created_at: '2026-10-04T08:42:00.000Z',
}
const ORDER = {
  id: 'order-1',
  status: 'IN_PROGRESS',
  callback_phone: null,
  customer: { phone: '+43 660 123 45' },
  tasks: [{ id: 'task-1', title: 'Bremsen', status: 'WAITING_CUSTOMER', lineItemsVersion: 2, lineItems: [] }],
} as unknown as WorkshopOrder

const preview = (over: Record<string, unknown> = {}) => ({
  current_total_gross: '240.00',
  extra_gross: '120.00',
  new_total_gross: '360.00',
  approver_name: 'Erika Musterfrau',
  approver_phone: '+43 660 123 45',
  approval_number_required: false,
  approval_number: null,
  task_waiting: true,
  ...over,
})

const ok = (body: unknown) => ({ ok: true, json: async () => body })
const refused = (status: number, body: Record<string, unknown>) => ({
  ok: false,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
})

let previewBody = preview()
let approveResponse: () => unknown = () => ok({})
let previewResponse: () => unknown = () => ok(previewBody)

const bodyOf = (suffix: string) => {
  const call = mocks.fetchWithAuth.mock.calls.find(([url]) => (url as string).endsWith(suffix))
  return call ? JSON.parse(call[1].body as string) : undefined
}
const writes = () =>
  mocks.fetchWithAuth.mock.calls
    .filter(([url, init]) => init?.method === 'POST' && !(url as string).endsWith('/preview'))
    .map(([url]) => url)

beforeEach(async () => {
  await changeUiLanguage('de')
  mocks.role = 'SALES'
  previewBody = preview()
  previewResponse = () => ok(previewBody)
  approveResponse = () => ok({ version_id: 'v1', total_gross: '360.00' })
  mocks.fetchWithAuth.mockImplementation(async (url: string) => {
    if (url.endsWith('/mechanic-findings')) return ok({ data: [FINDING] })
    if (url.endsWith('/preview')) return previewResponse()
    if (url.endsWith('/phone-approval')) return approveResponse()
    return ok({ id: 'x' })
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function openDialog(order: WorkshopOrder = ORDER) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <OpenFindingsBanner order={order} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  fireEvent.click(await screen.findByTestId('finding-phone-p1'))
  await screen.findByTestId('phone-answer-totals')
}

const choose = (answer: keyof typeof copy.answers) => fireEvent.click(screen.getByRole('radio', { name: copy.answers[answer] }))
const save = (name = copy.save) => fireEvent.click(screen.getByRole('button', { name }))

describe('PhoneAnswerDialog', () => {
  it('shows finding, photo, phone number and the gross totals', async () => {
    await openDialog()
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Bremsscheiben verschlissen')
    expect(screen.getByRole('img', { name: 'Scheibe' })).toHaveAttribute('src', 'https://media.example/1.jpg')
    expect(screen.getByRole('link', { name: '+43 660 123 45' })).toHaveAttribute('href', 'tel:+4366012345')
    const totals = screen.getByTestId('phone-answer-totals').textContent?.replace(/\s/g, ' ')
    expect(totals).toContain('120,00')
    expect(totals).toContain('240,00')
    expect(totals).toContain('360,00')
    expect(bodyOf('/preview')).toMatchObject({ line_items_version: 2, line_items: [{ itemNo: 'BR-1', qty: 1, unitPrice: 100 }] })
  })

  it('records a yes with the filled-in values: open, Ja, save', async () => {
    await openDialog()
    choose('YES')
    expect(screen.getByLabelText(copy.name)).toHaveValue('Erika Musterfrau')
    expect(screen.getByLabelText(copy.amount)).toHaveValue('360,00')
    save()
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith(copy.saved))
    expect(bodyOf('/phone-approval')).toMatchObject({
      expected_total_gross: '360.00',
      amount_gross: '360.00',
      customer_name: 'Erika Musterfrau',
      channel: 'PHONE',
      resume_task: true,
      line_items_version: 2,
    })
    expect(bodyOf('/phone-approval')).not.toHaveProperty('decided_at')
    expect(bodyOf('/phone-approval')).not.toHaveProperty('note')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('leaves the task waiting when the box is unticked and sends the note', async () => {
    await openDialog()
    choose('YES')
    fireEvent.click(screen.getByRole('checkbox', { name: copy.resume }))
    fireEvent.change(screen.getByLabelText(copy.note), { target: { value: ' bis Freitag ' } })
    save()
    await waitFor(() => expect(bodyOf('/phone-approval')).toMatchObject({ resume_task: false, note: 'bis Freitag' }))
  })

  it('cannot be saved without an answer, and not with an amount below the new total', async () => {
    await openDialog()
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.blocked.answer)
    choose('YES')
    fireEvent.change(screen.getByLabelText(copy.amount), { target: { value: '300' } })
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.blocked.amount)
  })

  it('shows the new amount and saves nothing else when the total changed meanwhile', async () => {
    await openDialog()
    choose('YES')
    approveResponse = () => refused(409, { code: 'ESTIMATE_TOTAL_CHANGED', current_total_gross: '420.00' })
    previewBody = preview({ new_total_gross: '420.00', extra_gross: '180.00' })
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent('420,00')
    await waitFor(() => expect(screen.getByLabelText(copy.amount)).toHaveValue('420,00'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('reads the lines again and shows the new amount when the task changed meanwhile', async () => {
    await openDialog()
    choose('YES')
    approveResponse = () => refused(409, { code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT', message: 'changed' })
    previewBody = preview({ new_total_gross: '420.00', extra_gross: '180.00' })
    const changed = { ...ORDER, tasks: [{ ...ORDER.tasks![0], lineItemsVersion: 3 }] }
    const answer = mocks.fetchWithAuth.getMockImplementation()!
    mocks.fetchWithAuth.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith('/api/workshop/orders/order-1') ? ok(changed) : answer(url, init),
    )
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.linesChanged)
    await waitFor(() => expect(screen.getByLabelText(copy.amount)).toHaveValue('420,00'))
    const previews = mocks.fetchWithAuth.mock.calls.filter(([url]) => (url as string).endsWith('/preview'))
    expect(JSON.parse(previews.at(-1)![1].body as string)).toMatchObject({ line_items_version: 3 })
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('rejects the finding on a no, with name and time as the reason, and adds no lines', async () => {
    await openDialog()
    choose('NO')
    save()
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith(copy.declined))
    expect(writes()).toEqual(['/api/agent-proposals/p1/reject'])
    expect(bodyOf('/reject').reason).toContain('Telefonisch abgelehnt von Erika Musterfrau')
  })

  it('adds a callback to My tasks when the customer was not reached', async () => {
    await openDialog()
    choose('NOT_REACHED')
    save(copy.saveCallback)
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith(copy.callbackSaved))
    expect(writes()).toEqual(['/api/tasks'])
    expect(bodyOf('/api/tasks')).toEqual({
      kind: 'CALLBACK',
      text: 'Rückruf Erika Musterfrau: Bremsscheiben verschlissen',
      due_on: todayInputValue(),
      workshop_order_id: 'order-1',
    })
  })

  it('shows the payer with a required approval number', async () => {
    previewBody = preview({ approver_name: 'Flotten GmbH', approval_number_required: true })
    await openDialog()
    expect(screen.getByTestId('phone-answer-approver')).toHaveTextContent('Flotten GmbH')
    choose('YES')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.blocked.approvalNumber)
    fireEvent.change(screen.getByLabelText(`${copy.approvalNumber} *`), { target: { value: 'FG-4711' } })
    save()
    await waitFor(() => expect(bodyOf('/phone-approval')).toMatchObject({ approval_number: 'FG-4711' }))
  })

  it('shows why the amounts cannot be calculated', async () => {
    previewResponse = () => refused(422, { code: 'ESTIMATE_CUSTOMER_INCOMPLETE' })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <OpenFindingsBanner order={ORDER} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByTestId('finding-phone-p1'))
    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement()
    expect(screen.queryByTestId('phone-answer-totals')).not.toBeInTheDocument()
  })

  it('offers no phone answer to a technician', async () => {
    mocks.role = 'TECH'
    const client = new QueryClient()
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <OpenFindingsBanner order={ORDER} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    await screen.findByTestId('open-finding-p1')
    expect(screen.queryByRole('button', { name: openCopy })).not.toBeInTheDocument()
  })

  it('has English texts', async () => {
    await changeUiLanguage('en')
    await openDialog()
    expect(screen.getByRole('radio', { name: enWorkshop.phoneAnswer.answers.YES })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: enWorkshop.phoneAnswer.save })).toBeInTheDocument()
  })
})
