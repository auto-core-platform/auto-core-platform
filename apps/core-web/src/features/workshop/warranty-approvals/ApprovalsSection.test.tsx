import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { workshopKeys } from '@/api/workshop'
import type { WarrantyApproval, WorkshopOrder } from '@/api/types'
import { deWorkshop } from '@/test/de-workshop'
import { approvalFixture, jsonResponse, orderFixture, renderWithApp } from './approval.testUtils'
import { ApprovalsSection } from './ApprovalsSection'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const text = deWorkshop.warranty.approval
const fetchMock = vi.mocked(fetchWithAuth)
const onClaimCreated = vi.fn()

function mockApi(approvals: WarrantyApproval[], options: { fail?: boolean; splitOff?: boolean } = {}) {
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes('/api/finance/settings')) return jsonResponse({ split_invoicing_enabled: !options.splitOff })
    if (options.fail) return jsonResponse({ message: 'boom' }, 500)
    if (init?.method === 'POST' && url.endsWith('/claim')) return jsonResponse({ id: 'claim-9' }, 201)
    if (init?.method) return jsonResponse(approvals[0] ?? {}, 201)
    return jsonResponse({ data: approvals })
  })
}

const writes = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method)
    .map(([url, init]) => [
      init?.method,
      String(url),
      init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
    ])

function renderSection(path?: string) {
  return renderWithApp(
    <ApprovalsSection order={orderFixture} access={accessForRole('SALES')} onClaimCreated={onClaimCreated} />,
    path,
  )
}

const base = '/api/workshop/orders/order-1/warranty-approvals'

describe('ApprovalsSection (AUT-4582)', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    onClaimCreated.mockReset()
  })
  afterEach(cleanup)

  it('shows the empty state when the order has no request', async () => {
    mockApi([])
    renderSection()

    expect(await screen.findByText(text.empty)).toBeInTheDocument()
  })

  it('shows a load error', async () => {
    mockApi([], { fail: true })
    renderSection()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText(text.empty)).not.toBeInTheDocument()
  })

  it('shows number, shares, proposal and the customer note of an approval', async () => {
    mockApi([approvalFixture()])
    renderSection()

    const card = await screen.findByTestId('approval-card')
    expect(card).toHaveTextContent('Nr. 4711')
    expect(card).toHaveTextContent(/1\.900,00/)
    expect(card).toHaveTextContent(/1\.100,00/)
    expect(card).toHaveTextContent(text.tellCustomer)
  })

  it('marks an expired approval in the list', async () => {
    mockApi([approvalFixture({ hints: ['EXPIRED'] })])
    renderSection()

    const card = await screen.findByTestId('approval-card')
    expect(within(card).getByText(text.expired)).toBeInTheDocument()
  })

  it('keeps the old request visible next to the higher one', async () => {
    mockApi([
      approvalFixture({ superseded: true }),
      approvalFixture({ id: 'request-2', previousRequestId: 'request-1', askedOn: '2026-10-05' }),
    ])
    renderSection()

    const [first, second] = await screen.findAllByTestId('approval-card')
    expect(first).toHaveTextContent(text.replaced)
    expect(second).toHaveTextContent('Folgeanfrage zu 01.10.2026')
  })

  it('asks with reason and planned lines, and says why saving is not possible yet', async () => {
    mockApi([])
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: deWorkshop.registryActions.askWarrantyApproval }))
    const dialog = await screen.findByRole('dialog', { name: text.ask.title })
    const save = within(dialog).getByRole('button', { name: text.ask.save })

    expect(save).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(text.ask.needReason)
    fireEvent.change(within(dialog).getByLabelText(text.ask.reason), { target: { value: 'Ruckeln' } })
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(text.ask.needLines)
    // One line: the cancelled part is no work, and the amount is after the line discount.
    expect(within(dialog).getByRole('checkbox', { name: /P1 · Getriebe.*1\.800,00/ })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(save)

    await waitFor(() =>
      expect(writes()).toEqual([['POST', base, { type: 'KULANZ', reason: 'Ruckeln', lineItemIds: ['line-1'] }]]),
    )
  })

  it('links the request for a higher amount to the answered one', async () => {
    mockApi([approvalFixture()])
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: text.action.askMore }))
    const dialog = await screen.findByRole('dialog', { name: text.ask.moreTitle })
    fireEvent.click(within(dialog).getByRole('button', { name: text.ask.save }))

    await waitFor(() => expect(writes()[0]?.[2]).toMatchObject({ previousRequestId: 'request-1' }))
  })

  it('preselects the work added since the first request when asking for more', async () => {
    // line-3 was added to the task after the request; line-4 is on the order but not covered by it.
    const line = (id: string, itemNo: string) => ({ id, type: 'PART', itemNo, description: itemNo, qty: 1, unitPrice: 400 })
    const [task] = orderFixture.tasks ?? []
    const order = {
      ...orderFixture,
      tasks: [{ ...task, lineItems: [...(task.lineItems ?? []), line('line-3', 'P3'), line('line-4', 'P4')] }],
    } as WorkshopOrder
    mockApi([approvalFixture({ coveredLineIds: ['line-1', 'line-3'] })])
    renderWithApp(<ApprovalsSection order={order} access={accessForRole('SALES')} onClaimCreated={onClaimCreated} />)
    fireEvent.click(await screen.findByRole('button', { name: text.action.askMore }))
    const dialog = await screen.findByRole('dialog', { name: text.ask.moreTitle })

    expect(within(dialog).getByRole('checkbox', { name: /P3/ })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: /P4/ })).not.toBeChecked()
    fireEvent.click(within(dialog).getByRole('button', { name: text.ask.save }))

    await waitFor(() => expect(writes()[0]?.[2]).toMatchObject({ lineItemIds: ['line-1', 'line-3'] }))
  })

  it('reads the requests again after a line was saved, and only then asks for more', async () => {
    const [task] = orderFixture.tasks ?? []
    const added = { id: 'line-3', type: 'PART', itemNo: 'P3', description: 'P3', qty: 1, unitPrice: 400 }
    const saved = {
      ...orderFixture,
      tasks: [{ ...task, lineItemsVersion: 2, lineItems: [...(task.lineItems ?? []), added] }],
    } as WorkshopOrder
    mockApi([approvalFixture()])
    let release = () => {}
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(workshopKeys.order('order-1'), orderFixture)
    function OrderPage() {
      const order = useQuery({ queryKey: workshopKeys.order('order-1'), queryFn: () => saved, staleTime: Infinity })
      return <ApprovalsSection order={order.data!} access={accessForRole('SALES')} onClaimCreated={onClaimCreated} />
    }
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <OrderPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await screen.findByTestId('approval-card')

    // The server now knows the new line; its answer is held back.
    const held = new Promise<void>((resolve) => (release = resolve))
    fetchMock.mockImplementation(async (input) => {
      if (String(input).includes('/api/finance/settings')) return jsonResponse({ split_invoicing_enabled: true })
      await held
      return jsonResponse({ data: [approvalFixture({ hints: ['OVER_MAXIMUM'], coveredLineIds: ['line-1', 'line-3'] })] })
    })
    // As the line save does it: the returned order goes into the cache.
    act(() => void queryClient.setQueryData(workshopKeys.order('order-1'), saved))

    await waitFor(() => expect(screen.getByRole('button', { name: text.action.askMore })).toBeDisabled())
    release()
    expect(await screen.findByText(/über dem Höchstbetrag/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: text.action.askMore })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: text.action.askMore }))
    const dialog = await screen.findByRole('dialog', { name: text.ask.moreTitle })
    expect(within(dialog).getByRole('checkbox', { name: /P3/ })).toBeChecked()
  })

  it('saves the answer and names what is missing', async () => {
    mockApi([approvalFixture({ status: 'ASKED', approvalNumber: null, validUntil: null, partsSharePct: null, laborSharePct: null, maxAmountNet: null, proposal: null })])
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: text.action.answer }))
    const dialog = await screen.findByRole('dialog', { name: text.answer.title })

    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(text.answer.needNumber)
    fireEvent.change(within(dialog).getByLabelText(text.answer.number), { target: { value: '4711' } })
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(text.answer.needValidUntil)
    fireEvent.change(within(dialog).getByLabelText(text.answer.validUntil), { target: { value: '31.01.2027' } })
    fireEvent.change(within(dialog).getByLabelText(text.answer.partsShare), { target: { value: '70' } })
    fireEvent.change(within(dialog).getByLabelText(text.answer.laborShare), { target: { value: '50' } })
    fireEvent.change(within(dialog).getByLabelText(text.answer.maximum), { target: { value: '3000' } })
    fireEvent.click(within(dialog).getByRole('button', { name: text.answer.save }))

    await waitFor(() =>
      expect(writes()).toEqual([
        [
          'PUT',
          `${base}/request-1/answer`,
          {
            status: 'APPROVED',
            approvalNumber: '4711',
            validUntil: '2027-01-31',
            partsSharePct: 70,
            laborSharePct: 50,
            maxAmountNet: 3000,
          },
        ],
      ]),
    )
  })

  it('moves the lines of a refused request to customer or dealer', async () => {
    mockApi([approvalFixture({ status: 'REFUSED', proposal: null })])
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: text.action.toDealer }))
    await waitFor(() => expect(writes()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: text.action.toCustomer }))

    await waitFor(() =>
      expect(writes()).toEqual([
        ['POST', `${base}/request-1/apply`, { restPayer: 'DEALER' }],
        ['POST', `${base}/request-1/apply`, { restPayer: 'CUSTOMER' }],
      ]),
    )
  })

  it('says why the dealer button is disabled while split invoicing is off', async () => {
    mockApi([approvalFixture({ status: 'REFUSED', proposal: null })], { splitOff: true })
    renderSection()

    expect(await screen.findByText(text.dealerSplitOff)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text.action.toDealer })).toBeDisabled()
    expect(screen.getByRole('button', { name: text.action.toCustomer })).toBeEnabled()
  })

  it.each([
    ['refused', 'REFUSED'],
    ['approved', 'APPROVED'],
  ] as const)('offers no payer change and no claim on a replaced %s request', async (_, status) => {
    mockApi([approvalFixture({ status, superseded: true })])
    renderSection()

    const card = await screen.findByTestId('approval-card')
    expect(within(card).queryByRole('button', { name: text.action.toDealer })).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: text.action.toCustomer })).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: text.action.applyShares })).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: text.action.createClaim })).not.toBeInTheDocument()
  })

  it('creates the claim from the approval and opens it', async () => {
    mockApi([approvalFixture()])
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: text.action.createClaim }))

    await waitFor(() => expect(onClaimCreated).toHaveBeenCalledWith('claim-9'))
  })

  it('runs the action of a Cmd+K link on the named request', async () => {
    mockApi([approvalFixture()])
    renderSection('/workshop/orders/order-1/garantie-kulanz?action=warrantyApproval.answer.request1')

    expect(await screen.findByRole('dialog', { name: text.answer.title })).toBeInTheDocument()
  })
})
