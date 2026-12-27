import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as brandApi from '@/api/brands'
import * as inventoryApi from '@/api/inventory'
import * as returnApi from '@/api/supplier-returns'
import * as creditApi from '@/api/vendor-credit-notes'
import * as vendorApi from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ReturnRulesCard } from '@/pages/vendors/ReturnRulesCard'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import { createMockReturnLine, createMockSupplierReturn } from '../../../e2e/utils/supplier-return-mocks'
import SupplierReturnDetail from './SupplierReturnDetail'
import SupplierReturnList from './SupplierReturnList'

registerGermanUiForTests()

const texts = deFinance.supplierReturns
const role = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
vi.mock('@/api/supplier-returns')
vi.mock('@/api/brands')
vi.mock('@/api/inventory')
vi.mock('@/api/vendors')
vi.mock('@/api/vendor-credit-notes')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const run = vi.fn()
const mutation = { mutateAsync: run, mutate: run, isPending: false } as never

beforeEach(() => {
  role.current = 'ADMIN'
  run.mockResolvedValue(createMockSupplierReturn())
  for (const hook of [
    returnApi.useCreateSupplierReturn, returnApi.useApproveSupplierReturn, returnApi.useSendSupplierReturn,
    returnApi.useCancelSupplierReturn, returnApi.useResolveSupplierReturn, returnApi.useCreditSupplierReturn,
    returnApi.useCloseSupplierReturnLine, returnApi.useSaveReturnRule, returnApi.useRemoveReturnRule,
  ]) vi.mocked(hook as () => unknown).mockReturnValue(mutation)
  vi.mocked(returnApi.useReturnChannel).mockReturnValue({ data: { method: 'PORTAL', portalUrl: 'https://portal.example.test' } } as never)
  vi.mocked(brandApi.useBrands).mockReturnValue({ data: [] } as never)
  vi.mocked(vendorApi.useVendors).mockReturnValue({ data: { data: [{ id: 'vendor-1', name: 'Teilehandel Muster GmbH' }] } } as never)
  vi.mocked(inventoryApi.useInventory).mockReturnValue({ data: { data: [{ id: 'item-1', sku: 'BP-1000', name: 'Bremsbelag' }] } } as never)
  vi.mocked(creditApi.useVendorCreditNotes).mockReturnValue({
    data: { notes: [{ id: 'note-1', credit_number: 'GS-77', credit_date: '2026-01-05', total_amount: '410.40' }] },
    isLoading: false,
  } as never)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const list = (data: returnApi.SupplierReturn[] | undefined, isError = false, more: { hasNextPage?: boolean; fetchNextPage?: () => void } = {}) => {
  vi.mocked(returnApi.useSupplierReturns).mockReturnValue({ data, isError, isLoading: false, ...more } as never)
  render(<MemoryRouter><SupplierReturnList /></MemoryRouter>)
}

const detail = (overrides: Parameters<typeof createMockSupplierReturn>[0] = {}) => {
  vi.mocked(returnApi.useSupplierReturn).mockReturnValue({ data: createMockSupplierReturn(overrides), isLoading: false } as never)
  render(
    <MemoryRouter initialEntries={['/supplier-returns/return-1']}>
      <Routes><Route path='/supplier-returns/:id' element={<SupplierReturnDetail />} /></Routes>
      <EntityActionConfirmHost />
    </MemoryRouter>,
  )
}

const sent = () => ({
  status: 'SENT' as const,
  sentAt: '2026-01-05T10:00:00.000Z',
  sentVia: 'EMAIL',
  lines: [createMockReturnLine({ quantity: 1, heldQuantity: 0, shippedQuantity: 1, openShippedQuantity: 1 })],
})

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const dialog = () => within(screen.getByRole('dialog'))
const type = (label: string | RegExp, value: string) => fireEvent.change(dialog().getByLabelText(label), { target: { value } })
const submit = (name: string) => fireEvent.click(dialog().getByRole('button', { name }))

describe('supplier return list (AUT-3298)', () => {
  it('WHEN returns are open THEN number, status, part and the deadline hint show', () => {
    list([createMockSupplierReturn({ returnDeadline: '2026-01-09', deadlineState: 'SOON' })])
    const row = within(screen.getByTestId('supplier-return-row'))
    expect(row.getByText('RS-2026-0001')).toBeInTheDocument()
    expect(row.getByText(texts.status.OPEN)).toBeInTheDocument()
    expect(row.getByTestId('return-deadline')).toHaveTextContent('Frist endet bald: 09.01.2026')
    expect(row.getByText(/Bremsbelagsatz vorne \(Beschädigt\)/)).toBeInTheDocument()
  })

  it('WHEN nothing is open THEN an empty text shows', () => {
    list([])
    expect(screen.getByText(texts.list.emptyOpen)).toBeInTheDocument()
  })

  it('WHEN loading fails THEN the error shows', () => {
    list(undefined, true)
    expect(screen.getByRole('alert')).toHaveTextContent(texts.loadFailed)
  })

  it('WHEN there are more returns THEN the next page is loaded on request', () => {
    const fetchNextPage = vi.fn()
    list([createMockSupplierReturn()], false, { hasNextPage: true, fetchNextPage })
    click(deCommon.dataTable.infinite.loadMore)
    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('WHEN the role may not receive goods THEN no new return is offered', () => {
    role.current = 'TECH'
    list([])
    expect(screen.queryByRole('button', { name: texts.list.create })).not.toBeInTheDocument()
  })

  it('WHEN a return is started from stock THEN supplier, part and quantity are sent', async () => {
    list([])
    click(texts.list.create)
    expect(dialog().getByRole('button', { name: texts.create.submit })).toBeDisabled()
    type(texts.vendor, 'vendor-1')
    type(texts.create.part, 'item-1')
    type(texts.quantity, '2')
    submit(texts.create.submit)
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith({
      vendorId: 'vendor-1',
      source: 'STOCK',
      workshopOrderNumber: undefined,
      lines: [{ catalogItemId: 'item-1', partNumber: undefined, description: undefined, reason: 'NOT_NEEDED', quantity: 2 }],
    }))
  })
})

describe('supplier return detail (AUT-3298)', () => {
  it('WHEN the brand is ordered by portal THEN the return goes by portal and needs its reference', async () => {
    detail()
    click(texts.detail.send)
    expect(dialog().getByLabelText(texts.send.via)).toHaveValue('PORTAL')
    expect(dialog().getByRole('button', { name: texts.send.mark })).toBeDisabled()
    expect(dialog().getByTestId('disabled-reason')).toHaveTextContent(texts.problems.reference)
    type(texts.send.reference, 'RMA-5')
    submit(texts.send.mark)
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith({ via: 'PORTAL', portalReference: 'RMA-5', language: 'de' }))
  })

  it('WHEN 3 of 5 are approved THEN the number and the part quantity are saved', async () => {
    detail({ lines: [createMockReturnLine({ quantity: 5, heldQuantity: 5 })] })
    click(texts.detail.approve)
    type(texts.approvalNumber, 'FG-12')
    type(/Freigegeben: Bremsbelagsatz vorne/, '3')
    submit(texts.save)
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith({ approvalNumber: 'FG-12', lines: [{ lineId: 'line-1', approvedQuantity: 3 }] }))
  })

  it('WHEN more is approved than returned THEN saving is disabled', () => {
    detail()
    click(texts.detail.approve)
    type(/Freigegeben: Bremsbelagsatz vorne/, '2')
    expect(dialog().getByRole('button', { name: texts.save })).toBeDisabled()
  })

  it('WHEN 342,00 is credited against 380,00 THEN the difference of 38,00 needs a reason', async () => {
    detail(sent())
    click(texts.detail.credit)
    type(texts.credit.note, 'note-1')
    type(/Gutgeschrieben netto/, '342')
    expect(dialog().getByTestId('credit-difference')).toHaveTextContent('38,00')
    expect(dialog().getByRole('button', { name: texts.save })).toBeDisabled()
    type(texts.credit.differenceReason, 'Bearbeitungsgebühr')
    submit(texts.save)
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith({
      creditNoteId: 'note-1',
      lines: [{ lineId: 'line-1', amount: 342, differenceReason: 'Bearbeitungsgebühr' }],
    }))
  })

  it('WHEN the supplier refuses THEN the goods go back to stock with a reason', async () => {
    detail(sent())
    click(texts.detail.resolve)
    expect(dialog().getByRole('button', { name: texts.resolve.restock })).toBeDisabled()
    type(texts.reason, 'Keine Garantie')
    submit(texts.resolve.restock)
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith({ lineId: 'line-1', pool: 'SHIPPED', disposition: 'RESTOCK', quantity: 1, reason: 'Keine Garantie' }))
  })

  it('WHEN a sent line is settled without credit note THEN its reason is saved', async () => {
    detail(sent())
    click(texts.detail.closeLine)
    type(texts.reason, 'Ersatzlieferung')
    submit(texts.save)
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith({ lineId: 'line-1', reason: 'Ersatzlieferung' }))
  })

  it('WHEN a part without catalog entry is refused THEN only scrapping is offered', () => {
    detail({ ...sent(), lines: [createMockReturnLine({ ...sent().lines[0], restockable: false })] })
    click(texts.detail.resolve)
    const options = within(dialog().getByLabelText(texts.resolve.what)).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([texts.resolve.disposition.SCRAP])
    expect(dialog().getByRole('button', { name: texts.resolve.scrap })).toBeInTheDocument()
  })

  it('WHEN the shipped units are settled and some are still here THEN only those can be resolved', () => {
    detail({ status: 'SENT', lines: [createMockReturnLine({ quantity: 5, heldQuantity: 2, shippedQuantity: 3, openShippedQuantity: 0, closedReason: 'Ersatz' })] })
    expect(screen.queryByRole('button', { name: texts.detail.closeLine })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: texts.detail.resolve })).toBeEnabled()
  })

  it('WHEN an open return is cancelled THEN it asks first', () => {
    detail()
    click(texts.detail.cancel)
    expect(run).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: texts.detail.cancel }))
    expect(run).toHaveBeenCalled()
  })

  it('WHEN the role may not receive goods THEN only the slip is offered', () => {
    role.current = 'TECH'
    detail()
    expect(screen.queryByRole('button', { name: texts.detail.send })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: texts.detail.resolve })).not.toBeInTheDocument()
  })
})

describe('return terms on the supplier (AUT-3298)', () => {
  const card = () => {
    vi.mocked(returnApi.useReturnRules).mockReturnValue({ data: [], isError: false } as never)
    render(<ReturnRulesCard vendor={{ id: 'vendor-1', supportedBrands: [{ id: 7, name: 'Marke A' }] } as Vendor} />)
  }

  it('WHEN days and deduction are saved for a brand THEN both are sent', async () => {
    card()
    expect(screen.getByText(texts.rules.empty)).toBeInTheDocument()
    click(texts.rules.add)
    type(texts.rules.brand, '7')
    type(texts.rules.days, '30')
    type(texts.rules.percent, '10')
    submit(texts.save)
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith({ vendorId: 'vendor-1', brandId: 7, returnDays: 30, deductionPercent: 10 }))
  })

  it('WHEN the deduction is over 100 THEN saving is disabled', () => {
    card()
    click(texts.rules.add)
    type(texts.rules.percent, '120')
    expect(dialog().getByRole('button', { name: texts.save })).toBeDisabled()
  })
})
