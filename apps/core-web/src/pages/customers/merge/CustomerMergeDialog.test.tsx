import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerMergeDialog } from './CustomerMergeDialog'
import * as mergeApi from '@/api/customer-merge'
import { deCustomers } from '@/test/de-customers'

const session = vi.hoisted(() => ({ role: 'SALES' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role) }))
vi.mock('@/api/customer-merge')
vi.mock('@/components/customers/BillToCustomerPicker', () => ({
  BillToCustomerPicker: ({ onChange }: { onChange: (next: { id: string; name: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'target', name: 'Ziel' })}>pick target</button>
  ),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const merge = vi.fn()
const COUNTS = { vehicles: 0, workshopOrders: 0, salesOrders: 0, invoices: 0, legacyDocuments: 0, tyreSets: 0, notes: 0 }
const record = (paymentTermsDays: number | null) => ({
  customer: { first_name: 'Ada', last_name: 'Test', payment_terms_days: paymentTermsDays, payment_terms_text: null },
  counts: COUNTS,
})

const NO_PHONES = { phones: [], phoneLimit: 5 }

function renderWithTarget(defaultSide: 'source' | 'target') {
  vi.mocked(mergeApi.useCustomerMergePreview).mockReturnValue({
    data: { source: record(30), target: record(null), defaultFieldSources: { paymentTerms: defaultSide }, blockedBy: null, ...NO_PHONES },
    isLoading: false,
    error: null,
  } as never)
  render(
    <MemoryRouter>
      <CustomerMergeDialog sourceId="source" open onOpenChange={vi.fn()} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'pick target' }))
}

describe('CustomerMergeDialog payment terms (AUT-2827)', () => {
  beforeEach(() => {
    merge.mockReset().mockResolvedValue({ targetCustomerId: 'target' })
    vi.mocked(mergeApi.useMergeCustomer).mockReturnValue({ mutateAsync: merge, isPending: false } as never)
  })

  afterEach(cleanup)

  it('shows SALES both values without a choice and sends no side', async () => {
    session.role = 'SALES'
    renderWithTarget('target')

    const terms = screen.getByTestId('customer-merge-payment-terms-kept')
    expect(terms).toHaveTextContent('30 Tage')
    expect(terms).toHaveTextContent(deCustomers.merge.paymentTermsKept)
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deCustomers.merge.confirm }))
    await waitFor(() => expect(merge).toHaveBeenCalledWith({ targetCustomerId: 'target', fieldSources: {} }))
  })

  it('lets ADMIN choose the side', () => {
    session.role = 'ADMIN'
    renderWithTarget('source')

    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(screen.queryByTestId('customer-merge-payment-terms-kept')).not.toBeInTheDocument()
  })
})

describe('CustomerMergeDialog phone numbers (AUT-4905)', () => {
  const party = (phone: string) => ({ customer: { first_name: 'Ada', last_name: 'Test', phone }, counts: COUNTS })
  const entry = (phone: string, side: 'source' | 'target') => ({ phone, kind: null, note: null, side })
  const [TARGET, SOURCE] = ['0664 1000001', '0316 2000002']
  const order = () => within(screen.getByTestId('customer-merge-phones')).getAllByRole('listitem').map((item) => item.textContent)

  function renderPhones(phones: ReturnType<typeof entry>[]) {
    vi.mocked(mergeApi.useMergeCustomer).mockReturnValue({ mutateAsync: merge, isPending: false } as never)
    vi.mocked(mergeApi.useCustomerMergePreview).mockReturnValue({
      data: { source: party(SOURCE), target: party(TARGET), defaultFieldSources: { phone: 'target' }, blockedBy: null, phones, phoneLimit: 5 },
      isLoading: false,
      error: null,
    } as never)
    render(
      <MemoryRouter>
        <CustomerMergeDialog sourceId="source" open onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'pick target' }))
  }

  afterEach(cleanup)

  it('lists the numbers after the merge, the preferred number of the chosen side first', () => {
    renderPhones([entry(TARGET, 'target'), entry(SOURCE, 'source'), entry('0512 3', 'source')])
    expect(order()).toEqual([TARGET, SOURCE, '0512 3'])

    const group = screen.getByRole('group', { name: deCustomers.merge.groups.phone })
    fireEvent.click(within(group).getByRole('radio', { name: new RegExp(SOURCE) }))

    expect(order()).toEqual([SOURCE, TARGET, '0512 3'])
    expect(screen.queryByTestId('customer-merge-phones-over-limit')).not.toBeInTheDocument()
  })

  it('names the numbers above the limit and still allows the merge', () => {
    const further = ['0512 3', '0512 4', '0512 5', '0512 6', '0512 7'].map((phone) => entry(phone, 'source'))
    renderPhones([entry(TARGET, 'target'), entry(SOURCE, 'source'), ...further])

    expect(screen.getByTestId('customer-merge-phones-over-limit')).toHaveTextContent(
      'Alle 7 Nummern bleiben erhalten. Über der Grenze von 5: 0512 6, 0512 7',
    )
    expect(screen.getByRole('button', { name: deCustomers.merge.confirm })).toBeEnabled()
  })
})
