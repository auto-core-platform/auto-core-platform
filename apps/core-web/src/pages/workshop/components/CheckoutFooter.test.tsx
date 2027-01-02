import { cleanup, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { CheckoutFooter } from './CheckoutFooter'

registerGermanUiForTests()

const payments = vi.hoisted(() => ({ rows: [] as unknown[] }))
const estimates = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('@/api/down-payments', () => ({ useDownPayments: () => ({ data: payments.rows }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('@/api/workshop-estimates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workshop-estimates')>()),
  useWorkshopOrderEstimate: () => ({ data: estimates.current }),
}))

/** 20 above the approved 100. */
const OVER_APPROVAL = { versions: [{ status: 'APPROVED', total_gross: '100.00' }], current_total_gross: '120.00', overrun_warning: null }

type FooterProps = ComponentProps<typeof CheckoutFooter>

/** 100 net, 120 gross. */
function renderFooter(props: Partial<FooterProps> = {}, status = 'COMPLETED') {
  const fixed = {
    isCheckoutOpen: false,
    primaryActionLabel: 'Abrechnung',
    activeInvoiceId: null,
    groupedCheckoutTasks: [],
    expandedTaskGroups: {},
    taskDiscountOverrides: {},
    totals: { subtotal: 100, discountTotal: 0, net: 100, tax: 20, gross: 120, shopSupplies: null },
    onPrimaryAction: vi.fn(),
    actionBinding: {
      definitions: createWorkOrderDetailActions(((key: string) => key) as unknown as TFunction<'workshop'>),
      record: { id: 'wo-1', status, invoice: null },
      access: accessForRole('SALES'),
    },
  } as unknown as FooterProps
  renderWithQueryClient(
    <MemoryRouter>
      <CheckoutFooter {...fixed} {...props} />
    </MemoryRouter>,
  )
  return within(document.getElementById('order-checkout')!)
}

describe('CheckoutFooter', () => {
  beforeEach(() => {
    payments.rows = []
    estimates.current = null
  })
  afterEach(cleanup)

  it.each([
    ['nothing is invoiced', 'none', null],
    ['all of the invoice is open', 120, 'Unbezahlt'],
    ['the invoice is paid', 0, 'Bezahlt'],
  ] as const)('WHEN %s THEN the gross amount stands alone, with its state beside it', (_name, outstanding, state) => {
    const footer = renderFooter({ outstanding })
    expect(footer.getByTestId('checkout-gross')).toHaveTextContent('€ 120,00')
    expect(footer.queryByTestId('order-total-due')).not.toBeInTheDocument()
    expect(footer.queryByText(/^(Unbezahlt|Bezahlt)$/)?.textContent ?? null).toBe(state)
  })

  it('WHEN the invoice is partly paid THEN the rest is a sum of its own', () => {
    const footer = renderFooter({ outstanding: 45 })
    expect(footer.getByTestId('order-total-due')).toHaveTextContent(`${deSales.orders.totals.due}€ 45,00`)
    expect(footer.queryByText('Unbezahlt')).not.toBeInTheDocument()
  })

  it('WHEN a down payment came in THEN it is taken off', () => {
    payments.rows = [{ status: 'PAID', gross: '50.00', paid: '50.00' }]
    const footer = renderFooter()
    expect(footer.getByTestId('order-total-down-payment')).toHaveTextContent('−€ 50,00')
    expect(footer.getByTestId('order-total-due')).toHaveTextContent('€ 70,00')
  })

  it('WHEN the order has a step of its own THEN that is the one button, with its reason below', () => {
    renderFooter({ primaryAction: <button type="button">Fertigmelden</button>, reason: 'Wartet auf 2 Teile' })
    expect(within(screen.getByTestId('workshop-order-main-action')).getAllByRole('button').map((button) => button.textContent)).toEqual(['Fertigmelden'])
    expect(screen.getByText('Wartet auf 2 Teile')).toBeInTheDocument()
  })

  it.each([
    ['closed: the reason below the button says it', false, 0],
    ['open: no reason is shown, so the totals say it', true, 1],
  ])('WHEN the order is above the approval and the billing is %s', (_name, isCheckoutOpen, hints) => {
    estimates.current = OVER_APPROVAL
    const footer = renderFooter({ isCheckoutOpen, overApprovalInReason: true, reason: 'Mehrkosten klären' })
    expect(footer.queryAllByTestId('checkout-overrun-hint')).toHaveLength(hints)
    expect(footer.queryAllByText('Mehrkosten klären')).toHaveLength(1 - hints)
  })

  it.each([
    ['nothing was paid', []],
    ['a down payment was only requested', [{ status: 'OPEN', gross: '50.00', paid: '0.00' }]],
  ])('WHEN the order is cancelled and %s THEN there is no amount and no billing (AUT-4826)', (_name, rows) => {
    payments.rows = rows
    const footer = renderFooter({}, 'CANCELLED')
    expect(footer.queryAllByRole('term')).toHaveLength(0)
    expect(footer.queryByRole('button', { name: 'Abrechnung' })).not.toBeInTheDocument()
  })

  it('WHEN a cancelled order has a received down payment THEN only that stands as credit (AUT-4826)', () => {
    payments.rows = [{ status: 'OPEN', gross: '50.00', paid: '20.00' }]
    const footer = renderFooter({}, 'CANCELLED')
    expect(footer.getByTestId('order-total-due')).toHaveTextContent(`${deSales.orders.totals.credit}€ 20,00`)
    expect(footer.getByTestId('order-total-down-payment')).toHaveTextContent('−€ 20,00')
    expect(footer.queryByTestId('order-total-down-payment-open')).not.toBeInTheDocument()
    expect(footer.queryByTestId('checkout-gross')).not.toBeInTheDocument()
    expect(footer.queryByTestId('checkout-net')).not.toBeInTheDocument()
  })

  it('WHEN billing is the step THEN the button opens it', () => {
    const onPrimaryAction = vi.fn()
    const footer = renderFooter({ onPrimaryAction })
    footer.getByRole('button', { name: 'Abrechnung' }).click()
    expect(onPrimaryAction).toHaveBeenCalledTimes(1)
  })
})
