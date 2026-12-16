import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as estimateApi from '@/api/workshop-estimates'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CheckoutFooter } from './CheckoutFooter'
import { overApprovedAmount } from './CheckoutOverrunHint'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return { ...actual, useWorkshopOrderEstimate: vi.fn() }
})
vi.mock('./CheckoutSummary', () => ({ CheckoutSummary: () => null }))

const estimateMock = vi.mocked(estimateApi.useWorkshopOrderEstimate)
const mockEstimate = (data: unknown) => estimateMock.mockReturnValue({ data } as ReturnType<typeof estimateApi.useWorkshopOrderEstimate>)

const overrun = (over: Partial<{ approved_total_gross: string; current_total_gross: string; requires_customer_notice: boolean }> = {}) => ({
  overrun_warning: { approved_total_gross: '216.00', current_total_gross: '270.00', requires_customer_notice: true, ...over },
})

function renderFooter(status: 'COMPLETED' | 'INVOICED' = 'COMPLETED') {
  return render(
    <MemoryRouter>
      <CheckoutFooter
        checkoutFooterTotal={270}
        checkoutFooterTotalKind="gross"
        isCheckoutOpen={false}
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
        checkoutSubtotal={0}
        checkoutDiscountTotal={0}
        checkoutNetTotal={0}
        checkoutTaxTotal={0}
        checkoutGrossTotal={0}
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
  it('is the gross difference while the customer still has to be told', () => {
    expect(overApprovedAmount(overrun().overrun_warning)).toBe(54)
  })
  it('is null once the customer was told, or when the order is not above the approval', () => {
    expect(overApprovedAmount(overrun({ requires_customer_notice: false }).overrun_warning)).toBeNull()
    expect(overApprovedAmount(overrun({ current_total_gross: '216.00' }).overrun_warning)).toBeNull()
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
    expect(screen.getByTestId('checkout-overrun-hint')).toHaveTextContent(/^Über Freigabe: .*54,00/)
    expect(screen.getByRole('button', { name: 'Abrechnung' })).toBeEnabled()
  })

  it('hides the hint when the customer was notified', () => {
    mockEstimate(overrun({ requires_customer_notice: false }))
    renderFooter()
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
  })

  it('hides the hint without an overrun and once the order is invoiced', () => {
    mockEstimate({ overrun_warning: null })
    renderFooter()
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
    cleanup()
    mockEstimate(overrun())
    renderFooter('INVOICED')
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
  })

  it('does not read the estimate for a role that may not manage estimates', () => {
    authRole.role = 'TECH'
    mockEstimate(overrun())
    renderFooter()
    expect(screen.queryByTestId('checkout-overrun-hint')).not.toBeInTheDocument()
    expect(estimateMock).not.toHaveBeenCalled()
  })
})
