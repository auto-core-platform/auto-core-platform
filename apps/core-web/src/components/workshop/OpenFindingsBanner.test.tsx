import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import type { WorkshopOrder } from '@/api/types'
import { workshopKeys } from '@/api/workshop'
import { DocumentNotices } from '@/components/document/DocumentNotices'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { changeUiLanguage } from '@/lib/i18n'
import { orderFindingsQuery } from './MechanicFindingAdvisorPanel'
import { OpenFindingsBanner } from './OpenFindingsBanner'
import deCommon from '../../../../../locales/de/common.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import enWorkshop from '../../../../../locales/en/workshop.json'

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  role: 'SALES' as string,
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(mocks.role as FixtureRole) }
})

const copy = deWorkshop.openFindings.banner
const LINE = { type: 'PART', item_no: 'TG-1', description: 'Traggelenk', quantity: 1, unit_price_cents: 8900 }
const finding = (over: Record<string, unknown> = {}) => ({
  proposal_id: 'p1',
  trace_id: 't1',
  status: 'PENDING',
  workshop_task_id: 'task-1',
  finding_text: 'Traggelenk links ausgeschlagen',
  mechanic_name: 'Lukas Hofer',
  media: [],
  summary: null,
  proposed_line_items: [],
  created_at: '2026-10-04T08:42:00.000Z',
  ...over,
})
const order = (over: Record<string, unknown> = {}) =>
  ({
    id: 'order-1',
    status: 'IN_PROGRESS',
    callback_phone: null,
    customer: { phone: '+43 660 123 45' },
    tasks: [{ id: 'task-1', title: 'Fahrwerk prüfen', lineItemsVersion: 2, lineItems: [] }],
    ...over,
  }) as unknown as WorkshopOrder

const ok = (body: unknown) => ({ ok: true, json: async () => body })
let findings: unknown[] = []
let findingsGate: Promise<void> | null = null
let orderGate: Promise<void> | null = null
let approveStatus = 200
let approveBody: Record<string, unknown> = {}
let linesStatus = 200
const posted = () =>
  mocks.fetchWithAuth.mock.calls
    .filter(([, init]) => init?.method && init.method !== 'GET')
    .map(([url, init]) => [init.method, url])

beforeEach(async () => {
  await changeUiLanguage('de')
  mocks.role = 'SALES'
  findings = [finding()]
  findingsGate = null
  orderGate = null
  approveStatus = 200
  approveBody = {}
  linesStatus = 200
  mocks.fetchWithAuth.mockImplementation(async (url: string) => {
    if (url.endsWith('/mechanic-findings')) {
      await findingsGate
      return ok({ data: findings })
    }
    if (url.endsWith('/approve') && approveStatus !== 200) {
      return { ok: false, status: approveStatus, json: async () => approveBody, text: async () => '' }
    }
    if (url.endsWith('/approve')) return ok({ id: 'p1', status: 'EXECUTED', preview_json: null, ...approveBody })
    if (url.endsWith('/line-items') && linesStatus !== 200) {
      return { ok: false, status: linesStatus, json: async () => ({}), text: async () => '' }
    }
    return ok({ id: 'order-1', tasks: [] })
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function LocationProbe() {
  const { pathname, search } = useLocation()
  return (
    <>
      <div data-testid='location'>{pathname + search}</div>
      <Link to='/customers/customer-1'>leave</Link>
    </>
  )
}

/** As on the order page: the banner is the detail of a notice, which is gone with the last open finding. */
function BannerInNotices({ value }: { value: WorkshopOrder }) {
  const { data } = useQuery(orderFindingsQuery(value.id))
  useQuery({
    queryKey: workshopKeys.detail(value.id),
    queryFn: async () => {
      await orderGate
      return value
    },
  })
  const isOpen = (data?.data ?? []).some((entry) => entry.status === 'PENDING')
  return (
    <DocumentNotices
      notices={isOpen ? [{ id: 'findings', content: 'Offener Befund' }] : []}
      details={<OpenFindingsBanner order={value} />}
    />
  )
}

function renderBanner(value: WorkshopOrder = order(), page = <OpenFindingsBanner order={value} />) {
  window.history.replaceState(null, '', '/workshop/orders/order-1')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <BrowserRouter>
      <QueryClientProvider client={client}>
        <Routes>
          <Route path='/workshop/orders/:id' element={page} />
          <Route path='*' element={null} />
        </Routes>
        <LocationProbe />
      </QueryClientProvider>
    </BrowserRouter>,
  )
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

/** Accepts the finding and stops while the page loads the findings again; the returned function lets them arrive. */
async function acceptWithSlowReload() {
  approveBody = { preview_json: { created_task_id: 'task-new' } }
  renderBanner()
  const button = await screen.findByRole('button', { name: copy.accept })
  let release = () => {}
  findingsGate = new Promise<void>((resolve) => {
    release = resolve
  })
  fireEvent.click(button)
  const loads = () => mocks.fetchWithAuth.mock.calls.filter(([url]) => url.endsWith('/mechanic-findings'))
  await waitFor(() => expect(loads().length).toBeGreaterThan(1))
  await settle()
  findings = [finding({ status: 'EXECUTED' })]
  return release
}

describe('OpenFindingsBanner', () => {
  it('names mechanic, time and task and offers estimate, call and reject', async () => {
    renderBanner()
    const article = await screen.findByTestId('open-finding-p1')
    expect(article).toHaveTextContent('Lukas Hofer, 04.10.2026, 10:42, Fahrwerk prüfen')
    expect(article).toHaveTextContent('Traggelenk links ausgeschlagen')
    expect(screen.getByRole('button', { name: copy.accept })).toBeEnabled()
    expect(screen.getByRole('button', { name: copy.reject })).toBeEnabled()
    expect(screen.getByRole('link', { name: copy.call })).toHaveAttribute('href', 'tel:+4366012345')
  })

  it('shows the English labels', async () => {
    await changeUiLanguage('en')
    renderBanner()
    expect(await screen.findByRole('button', { name: enWorkshop.openFindings.banner.accept })).toBeEnabled()
    expect(screen.getByRole('heading', { name: enWorkshop.openFindings.banner.heading })).toBeInTheDocument()
  })

  it('renders nothing without an open finding', async () => {
    findings = [finding({ status: 'EXECUTED' })]
    renderBanner()
    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByTestId('open-findings-banner')).not.toBeInTheDocument()
  })

  it('renders nothing when the findings cannot be loaded', async () => {
    mocks.fetchWithAuth.mockResolvedValue({ ok: false, status: 500, json: async () => ({}), text: async () => '' })
    renderBanner()
    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByTestId('open-findings-banner')).not.toBeInTheDocument()
  })

  it('opens the task that accepting a finding without lines created', async () => {
    approveBody = { preview_json: { created_task_id: 'task-new' } }
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.accept }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/order-1?focusTask=task-new'))
    expect(mocks.toast.success).toHaveBeenCalledWith(copy.taskCreated)
    expect(posted()).toEqual([['POST', '/api/agent-proposals/p1/approve']])
  })

  it('takes no second answer while the page still loads the created task, also not in Cmd+K', async () => {
    const release = await acceptWithSlowReload()
    expect(screen.getByRole('button', { name: copy.accept })).toBeDisabled()
    expect(screen.getByRole('button', { name: copy.reject })).toBeDisabled()
    const palette = renderHook(() => useMountedPageActions())
    await waitFor(() =>
      expect(palette.result.current.find((item) => item.id === 'workshopFinding.accept')?.disabled).toBe(true),
    )
    release()
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?focusTask=task-new'))
    expect(mocks.toast.success).toHaveBeenCalledTimes(1)
  })

  it('does not pull the advisor back when they left the order before the created task was loaded', async () => {
    const release = await acceptWithSlowReload()
    fireEvent.click(screen.getByRole('link', { name: 'leave' }))
    expect(screen.getByTestId('location').textContent).toBe('/customers/customer-1')
    release()
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith(copy.taskCreated))
    await settle()
    expect(screen.getByTestId('location').textContent).toBe('/customers/customer-1')
  })

  it('opens the created task also when the notice of the last open finding is gone before the order is loaded', async () => {
    approveBody = { preview_json: { created_task_id: 'task-new' } }
    renderBanner(order(), <BannerInNotices value={order()} />)
    // The details are closed, but stay mounted.
    const button = await screen.findByRole('button', { name: copy.accept, hidden: true })
    let release = () => {}
    orderGate = new Promise<void>((resolve) => {
      release = resolve
    })
    findings = [finding({ status: 'EXECUTED' })]
    fireEvent.click(button)
    await waitFor(() => expect(screen.queryByTestId('open-findings-banner')).not.toBeInTheDocument())
    expect(screen.getByTestId('location').textContent).toBe('/workshop/orders/order-1')
    release()
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?focusTask=task-new'))
  })

  it('claims no new task when the finding without lines was accepted before', async () => {
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.accept }))
    await waitFor(() => expect(mocks.toast.info).toHaveBeenCalledWith(copy.alreadyAccepted))
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(screen.getByTestId('location').textContent).toBe('/workshop/orders/order-1')
  })

  it('says that the finding is still open when its task was not created', async () => {
    approveStatus = 409
    approveBody = { code: 'AGENT_FINDING_TASK_NOT_CREATED', message: 'not created' }
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.accept }))
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith('Die Aufgabe wurde nicht angelegt. Der Befund ist noch offen.'),
    )
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(screen.getByTestId('location').textContent).toBe('/workshop/orders/order-1')
    expect(screen.getByTestId('open-finding-p1')).toBeInTheDocument()
  })

  it('approves first and then adds the proposed lines to the task', async () => {
    findings = [finding({ proposed_line_items: [LINE] })]
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.accept }))
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith(copy.accepted))
    expect(posted().map(([, url]) => url)).toEqual([
      '/api/agent-proposals/p1/approve',
      '/api/workshop/orders/order-1/tasks/task-1/line-items',
    ])
  })

  it('says the lines are missing when the finding is approved but the line save fails', async () => {
    findings = [finding({ proposed_line_items: [LINE] })]
    linesStatus = 409
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.accept }))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith(copy.linesFailed))
    expect(mocks.toast.success).not.toHaveBeenCalledWith(copy.accepted)
  })

  it('changes no task when the approval fails', async () => {
    findings = [finding({ proposed_line_items: [LINE] })]
    approveStatus = 409
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.accept }))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled())
    expect(posted()).toEqual([['POST', '/api/agent-proposals/p1/approve']])
  })

  it('does not offer to accept a finding whose task is done, also not in Cmd+K, rejecting stays possible', async () => {
    renderBanner(order({ tasks: [{ id: 'task-1', title: 'Fahrwerk prüfen', status: 'DONE', lineItems: [] }] }))
    expect(await screen.findByRole('button', { name: copy.accept })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.taskDone)
    expect(screen.getByRole('button', { name: copy.reject })).toBeEnabled()
    const palette = renderHook(() => useMountedPageActions())
    await waitFor(() =>
      expect(palette.result.current.find((item) => item.id === 'workshopFinding.accept')?.disabled).toBe(true),
    )
  })

  it('shows the localized error when the approval conflicts', async () => {
    approveStatus = 409
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.accept }))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Die Anfrage steht im Konflikt mit dem aktuellen Stand.'))
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('rejects with the typed reason', async () => {
    renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: copy.reject }))
    fireEvent.change(screen.getByLabelText(copy.reasonLabel), { target: { value: ' doppelt ' } })
    fireEvent.click(screen.getByTestId('finding-reject-confirm'))
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith(copy.rejected))
    const call = mocks.fetchWithAuth.mock.calls.find(([url]) => url === '/api/agent-proposals/p1/reject')
    expect(JSON.parse(call?.[1].body)).toEqual({ reason: 'doppelt' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('disables the estimate button with its reason on a completed order, rejecting stays possible', async () => {
    renderBanner(order({ status: 'COMPLETED' }))
    expect(await screen.findByRole('button', { name: copy.accept })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.closed)
    expect(screen.getByRole('button', { name: copy.reject })).toBeEnabled()
  })

  it('does not offer to accept a finding whose task is gone', async () => {
    renderBanner(order({ tasks: [] }))
    expect(await screen.findByRole('button', { name: copy.accept })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.taskGone)
  })

  it('offers no answer to a member without the supervision rights', async () => {
    mocks.role = 'TECH'
    renderBanner()
    await screen.findByTestId('open-finding-p1')
    expect(screen.queryByRole('button', { name: copy.accept })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.reject })).not.toBeInTheDocument()
  })

  it('offers each open finding in Cmd+K, and one open finding directly', async () => {
    findings = [finding(), finding({ proposal_id: 'p2', finding_text: 'Ölverlust' })]
    renderBanner()
    await screen.findByTestId('open-finding-p2')
    const palette = renderHook(() => useMountedPageActions())
    await waitFor(() => {
      const accept = palette.result.current.find((item) => item.id === 'workshopFinding.accept')
      expect(accept?.children).toHaveLength(2)
    })
    expect(palette.result.current.find((item) => item.id === 'workshopFinding.reject')?.children).toHaveLength(2)

    cleanup()
    findings = [finding()]
    renderBanner()
    await screen.findByTestId('open-finding-p1')
    const single = renderHook(() => useMountedPageActions())
    await waitFor(() => {
      const accept = single.result.current.find((item) => item.id === 'workshopFinding.accept')
      expect(accept).toBeDefined()
      expect(accept?.children).toBeUndefined()
    })
  })
})

describe('OpenFindingsBanner: several numbers (AUT-4905)', () => {
  const further_phones = [{ phone: '0316 555123', kind: 'WORK', note: null }]
  const others = deCommon.customerPhones.others

  it('offers the own number of the customer too when the button calls the callback number', async () => {
    renderBanner(order({ callback_phone: '0699 1112223', customer: { phone: '0660 12345', further_phones } }))
    expect(await screen.findByRole('link', { name: copy.call })).toHaveAttribute('href', 'tel:06991112223')
    fireEvent.click(screen.getByRole('button', { name: others }))

    expect(screen.getByRole('link', { name: /0660 12345/ })).toHaveAttribute('href', 'tel:066012345')
    expect(screen.getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('renders no extra button with one number', async () => {
    renderBanner()
    expect(await screen.findByRole('link', { name: copy.call })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: others })).not.toBeInTheDocument()
  })
})
