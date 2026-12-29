import { cleanup, fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as estimateApi from '@/api/workshop-estimates'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CheckoutFooter } from './CheckoutFooter'
import { overApprovedAmount } from '@/features/workshop/estimate-over-approval'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return { ...actual, useWorkshopOrderEstimate: vi.fn() }
})
vi.mock('./CheckoutSummary', () => ({
  hasOpenInvoiceStep: () => false,
  CheckoutSummary: () => (
    <>
      <input aria-label="discount" data-checkout-discount="" />
      <input aria-label="reason" />
      <button type="button">other</button>
    </>
  ),
}))

const estimateMock = vi.mocked(estimateApi.useWorkshopOrderEstimate)
const mockEstimate = (data: unknown) => estimateMock.mockReturnValue({ data } as ReturnType<typeof estimateApi.useWorkshopOrderEstimate>)

const estimateWith = (
  over: Partial<{ approved: string | null; current: string | null; toldAmount: string | null }> = {},
) => {
  const { approved = '216.00', current = '270.00', toldAmount = null } = { ...over }
  return {
    versions: approved === null ? [] : [{ status: 'APPROVED', total_gross: approved }],
    current_total_gross: current,
    overrun_warning: toldAmount === null ? null : { notified_amount_gross: toldAmount },
  } as unknown as Parameters<typeof overApprovedAmount>[0]
}
const overrun = estimateWith

function renderFooter(
  status: 'COMPLETED' | 'INVOICED' = 'COMPLETED',
  checkout: { isCheckoutOpen?: boolean; onCommitDiscounts?: () => void } = {},
) {
  return renderWithQueryClient(
    <MemoryRouter>
      <CheckoutFooter
        isCheckoutOpen={checkout.isCheckoutOpen ?? false}
        onCommitDiscounts={checkout.onCommitDiscounts}
        primaryActionLabel="Abrechnung"
        onPrimaryAction={vi.fn()}
        onClose={vi.fn()}
        activeInvoiceId={null}
        fetchedInvoice={undefined}
        isInvoiceLoading={false}
        isLocked={false}
        canCreateDraftInCheckout={false}
        canIssueInvoiceInCheckout={false}
        createDraftPending={false}
        issuePending={false}
        groupedCheckoutTasks={[]}
        expandedTaskGroups={{}}
        taskDiscountOverrides={{}}
        totals={{ subtotal: 0, discountTotal: 0, net: 0, tax: 0, gross: 0, shopSupplies: null }}
        onToggleGroup={vi.fn()}
        onTaskDiscountValueChange={vi.fn()}
        onLineDiscountTypeChange={vi.fn()}
        onLineDiscountValueChange={vi.fn()}
        onCreateDraftInvoice={vi.fn()}
        onIssueInvoice={vi.fn()}
        onReopenTask={vi.fn()}
        actionBinding={{
          definitions: createWorkOrderDetailActions(((key: string) => key) as unknown as TFunction<'workshop'>),
          record: { id: 'wo-1', status, invoice: null },
          access: accessForRole('OWNER'),
        }}
      />
    </MemoryRouter>,
  )
}

describe('overApprovedAmount', () => {
  it('measures a partly approved estimate against the approved part (AUT-3886)', () => {
    const partly = {
      versions: [{ status: 'APPROVED', total_gross: '280.07', approved_total_gross: '160.08' }],
      current_total_gross: '180.08',
      overrun_warning: null,
    } as unknown as Parameters<typeof overApprovedAmount>[0]
    expect(overApprovedAmount(partly)).toBe(20)
  })

  it('is the gross difference from the first cent while the customer was not told, also below the threshold', () => {
    expect(overApprovedAmount(estimateWith())).toBe(54)
    expect(overApprovedAmount(estimateWith({ current: '226.80' }))).toBe(10.8)
    expect(overApprovedAmount(estimateWith({ current: '216.01' }))).toBe(0.01)
  })
  it('is null once the customer was told the current amount, but not when the order grew past the told amount', () => {
    expect(overApprovedAmount(estimateWith({ toldAmount: '270.00' }))).toBeNull()
    expect(overApprovedAmount(estimateWith({ current: '300.00', toldAmount: '270.00' }))).toBe(84)
  })
  it('is null when the order is not above the approval or nothing is approved', () => {
    expect(overApprovedAmount(estimateWith({ current: '216.00' }))).toBeNull()
    expect(overApprovedAmount(estimateWith({ approved: null }))).toBeNull()
    expect(overApprovedAmount(estimateWith({ current: null }))).toBeNull()
    expect(overApprovedAmount(null)).toBeNull()
  })
})

describe('CheckoutFooter overrun hint (AUT-2719)', () => {
  beforeEach(() => {
    authRole.role = 'SALES'
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows "Über Freigabe" next to the total and keeps the billing action enabled', () => {
    mockEstimate(overrun())
    renderFooter()
    expect(screen.getByTestId('checkout-overrun-hint')).toHaveTextContent(/^Über Freigabe: .*54,00.* brutto$/)
    expect(screen.getByRole('button', { name: 'Abrechnung' })).toBeEnabled()
  })

  it('hides the hint when the customer was notified', () => {
    mockEstimate(overrun({ toldAmount: '270.00' }))
    renderFooter()
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
  })

  it('hides the hint without an overrun and once the order is invoiced', () => {
    mockEstimate(overrun({ current: '216.00' }))
    renderFooter()
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
    cleanup()
    mockEstimate(overrun())
    renderFooter('INVOICED')
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
  })

  it('shows accounting the amount above the approval before billing (AUT-3896)', () => {
    authRole.role = 'ACCOUNTING'
    mockEstimate(overrun())
    renderFooter()
    expect(screen.getByTestId('checkout-overrun-hint')).toHaveTextContent(/54,00/)
  })

  it('does not read the estimate for a role that may not read estimates', () => {
    authRole.role = 'TECH'
    mockEstimate(overrun())
    renderFooter()
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
    expect(estimateMock).not.toHaveBeenCalled()
  })
})

describe('CheckoutFooter discount fields (AUT-4046)', () => {
  afterEach(cleanup)

  it('stores the discounts when a discount field is left, not another field or a button', () => {
    mockEstimate(null)
    const onCommitDiscounts = vi.fn()
    renderFooter('COMPLETED', { isCheckoutOpen: true, onCommitDiscounts })

    fireEvent.blur(screen.getByRole('button', { name: 'other' }))
    fireEvent.blur(screen.getByRole('textbox', { name: 'reason' }))
    expect(onCommitDiscounts).not.toHaveBeenCalled()

    fireEvent.blur(screen.getByRole('textbox', { name: 'discount' }))
    expect(onCommitDiscounts).toHaveBeenCalledTimes(1)
  })
})
