import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { deWorkshop } from '@/test/de-workshop'
import type { OrderCostBearerSummary, WorkshopOrder } from '@/api/types'
import { deriveNextStep } from '@/features/workshop/next-step'
import {
  costBearerSignature,
  customerTotals,
  hasOtherCostBearers,
  invoiceOfBilledTask,
  otherCostBearers,
  isSplitSummary,
  pendingCustomerDiscount,
} from './cost-bearer-view'
import { CostBearerTotals } from './CostBearerTotals'

registerGermanUiForTests()

const group = (cost_bearer: 'CUSTOMER' | 'WARRANTY' | 'GOODWILL', net: number) => ({
  cost_bearer,
  total_net: net.toFixed(2),
  total_tax: (net * 0.2).toFixed(2),
  total_gross: (net * 1.2).toFixed(2),
  payer_missing: false,
  payer_names: [],
})

const summary: OrderCostBearerSummary = {
  split_invoicing: true,
  internal_net: '100.00',
  recall_tasks_without_payer: [],
  warranty_lines_without_claim: 0,
  groups: [group('CUSTOMER', 100), { ...group('WARRANTY', 200), payer_missing: true }],
}

const order = (costBearer: string, invoices: unknown[] = []) =>
  ({ status: 'COMPLETED', invoices, tasks: [{ id: 't1', cost_bearer: costBearer, lineItems: [{ id: 'l1' }] }] }) as unknown as WorkshopOrder

describe('cost bearer view (AUT-4047)', () => {
  it('is needed only when somebody else than the customer may pay', () => {
    expect(hasOtherCostBearers(order('CUSTOMER'))).toBe(false)
    expect(hasOtherCostBearers(order('WARRANTY'))).toBe(true)
    expect(hasOtherCostBearers(order('CUSTOMER', [{ id: 'i', cost_bearer: 'GOODWILL' }]))).toBe(true)
  })

  it('names who pays the lines of a task besides the customer, each once (AUT-4962)', () => {
    const task = (bearer: string, lines: unknown[]) => ({ cost_bearer: bearer, lineItems: lines }) as unknown as Parameters<typeof otherCostBearers>[0]
    expect(otherCostBearers(task('CUSTOMER', [{ id: 'l1' }]))).toEqual([])
    expect(otherCostBearers(task('WARRANTY', []))).toEqual(['WARRANTY'])
    expect(otherCostBearers(task('CUSTOMER', [{ id: 'l1' }, { id: 'l2', costBearer: 'GOODWILL' }, { id: 'l3', costBearer: 'GOODWILL' }]))).toEqual(['GOODWILL'])
  })

  describe('invoice that fixes a task (AUT-4962)', () => {
    type Billing = Parameters<typeof invoiceOfBilledTask>[0]
    type Task = Parameters<typeof invoiceOfBilledTask>[1]
    const invoice = (id: string, line_item_ids: string[], more = {}) => ({ id, status: 'ISSUED', cost_bearer: 'WARRANTY', billing_round: 1, line_item_ids, ...more })
    const billed = (invoices: unknown[], lineItems: unknown[]) =>
      invoiceOfBilledTask({ billing_round: 1, invoices } as unknown as Billing, { cost_bearer: 'WARRANTY', lineItems } as Task)?.id ?? null

    it('is the issued invoice with its lines, while the task of a draft stays open', () => {
      const invoices = [invoice('i-customer', ['l1'], { cost_bearer: 'CUSTOMER' }), invoice('i-maker', ['l2'], { status: 'DRAFT' })]
      expect(billed(invoices, [{ id: 'l1' }])).toBe('i-customer')
      expect(billed(invoices, [{ id: 'l2' }])).toBeNull()
      expect(billed(invoices, [{ id: 'on-no-invoice' }])).toBeNull()
    })

    it('tells two warranty payers apart: only the task on the issued invoice is fixed', () => {
      const invoices = [invoice('i-maker', ['l1']), invoice('i-insurer', ['l2'], { status: 'DRAFT' })]
      expect(billed(invoices, [{ id: 'l1' }])).toBe('i-maker')
      expect(billed(invoices, [{ id: 'l2' }])).toBeNull()
    })

    it('names the own invoice of each task when both payers have theirs', () => {
      const invoices = [invoice('i-maker', ['l1']), invoice('i-insurer', ['l2'])]
      expect(billed(invoices, [{ id: 'l1' }])).toBe('i-maker')
      expect(billed(invoices, [{ id: 'l2' }])).toBe('i-insurer')
    })

    it.each([
      ['a cancelled invoice', { status: 'CANCELLED' }],
      ['an invoice that is credited in full', { fully_credited_at: '2026-11-05T12:00:00.000Z' }],
      ['an invoice of an earlier round', { billing_round: 0 }],
    ])('does not count %s', (_name, more) => {
      expect(billed([invoice('i', ['l1'], more)], [{ id: 'l1' }])).toBeNull()
    })

    it('stays open while one line can still be billed, and without lines', () => {
      const mixed = [{ id: 'l1' }, { id: 'l2', costBearer: 'CUSTOMER' }]
      expect(billed([invoice('i', ['l1'])], mixed)).toBeNull()
      expect(billed([invoice('i', ['l1']), invoice('c', ['l2'])], mixed)).toBe('i')
      expect(billed([invoice('i', ['l1'])], [])).toBeNull()
    })

    it.each([
      { name: 'the goodwill invoice is a draft', customer: {}, goodwill: { status: 'DRAFT' }, expected: null },
      { name: 'the customer invoice is a draft', customer: { status: 'DRAFT' }, goodwill: {}, expected: null },
      { name: 'there is no goodwill invoice yet', customer: {}, goodwill: null, expected: null },
      { name: 'both are issued', customer: {}, goodwill: {}, expected: 'i-customer' },
    ])('looks at both invoices of a goodwill line the customer shares: $name', ({ customer, goodwill, expected }) => {
      const invoices = [
        ...(goodwill ? [invoice('i-goodwill', ['l1'], { cost_bearer: 'GOODWILL', ...goodwill })] : []),
        invoice('i-customer', ['l1'], { cost_bearer: 'CUSTOMER', ...customer }),
      ]
      expect(billed(invoices, [{ id: 'l1', costBearer: 'GOODWILL', customerSharePct: 50 }])).toBe(expected)
    })

    it.each([
      { share: 0, bearer: 'GOODWILL' },
      { share: 100, bearer: 'CUSTOMER' },
    ])('needs one invoice for a goodwill line with a customer share of $share %', ({ share, bearer }) => {
      expect(billed([invoice('i', ['l1'], { cost_bearer: bearer })], [{ id: 'l1', costBearer: 'GOODWILL', customerSharePct: share }])).toBe('i')
    })

    it('leaves out cancelled parts with their deposit: no invoice ever has them', () => {
      const cancelled = { id: 'part', partExecutionStatus: 'CANCELLED' }
      const deposit = { id: 'deposit', linked_line_id: 'part' }
      expect(billed([invoice('i', ['l1'])], [cancelled, deposit, { id: 'l1' }])).toBe('i')
      expect(billed([invoice('i', ['l1'])], [cancelled, deposit])).toBeNull()
    })
  })

  it('applies only with split invoicing and another payer', () => {
    expect(isSplitSummary(summary)).toBe(true)
    expect(isSplitSummary({ ...summary, split_invoicing: false })).toBe(false)
    expect(isSplitSummary({ split_invoicing: true, internal_net: null, recall_tasks_without_payer: [], warranty_lines_without_claim: 0, groups: [group('CUSTOMER', 1)] })).toBe(false)
  })

  it('shows the customer amount, zero when the customer pays nothing', () => {
    expect(customerTotals(summary, { net: 0, tax: 0 })).toEqual({ net: 100, tax: 20, gross: 120, vat: null })
    expect(customerTotals({ ...summary, groups: [group('WARRANTY', 200)] }, { net: 0, tax: 0 }).gross).toBe(0)
  })

  // € 35,00 x 7 loaner days next to another payer: net 204,19 + VAT 40,84, agreed 245,00 (AUT-3986).
  it.each([
    [{ net: 0, tax: 0 }, 245],
    [{ net: -10, tax: -2 }, 233],
  ])('keeps the server gross of a gross-priced line with pending discount %o', (pending, gross) => {
    const customer = { ...group('CUSTOMER', 204.19), total_tax: '40.84', total_gross: '245.00' }
    expect(customerTotals({ ...summary, groups: [customer] }, pending).gross).toBe(gross)
  })

  // A € 300 goodwill line, half paid by the customer: saving puts the discount on their € 150.
  it.each([
    ['PERCENTAGE', '10', { net: -15, tax: -3 }],
    ['FLAT_AMOUNT', '10', { net: -10, tax: -2 }],
    ['FLAT_AMOUNT', '200', { net: -150, tax: -30 }],
    ['PERCENTAGE', '7,5', { net: -11.25, tax: -2.25 }],
    ['FLAT_AMOUNT', '7,5', { net: -7.5, tax: -1.5 }],
    // The draft already stores it, written with a dot: nothing is left to apply.
    ['PERCENTAGE', '7,5', { net: 0, tax: 0 }, '7.5'],
  ] as const)('applies an unsaved %s discount of %s to the customer part', (type, value, expected, stored?: string) => {
    const lineItem = { id: 'l1', qty: 1, unitPrice: 300, type: 'LABOR', costBearer: 'GOODWILL', customerSharePct: 50, taxRate: 20 }
    const pending = pendingCustomerDiscount({
      rows: [{ rowKey: 't1:l1', taskId: 't1', lineItem: lineItem as never }],
      tasks: [{ id: 't1' }],
      overrides: { 't1:l1': { type, value } },
      seed: stored ? { 't1:l1': { type, value: stored } } : {},
      invoice: null,
    })
    expect(pending).toEqual(expected)
  })

  it('reads the amounts again after a status change of an invoice', () => {
    const before = costBearerSignature(order('WARRANTY', [{ id: 'i', status: 'DRAFT' }]), null)
    expect(costBearerSignature(order('WARRANTY', [{ id: 'i', status: 'ISSUED' }]), null)).not.toBe(before)
  })
})

describe('CostBearerTotals', () => {
  it('lists every payer with amount, invoice link or missing draft', () => {
    render(
      <MemoryRouter>
        <CostBearerTotals
          view={{ status: 'ready', summary, customer: customerTotals(summary, { net: 0, tax: 0 }) }}
          invoices={[{ id: 'inv-1', draft_number: 'RE-D-83', status: 'DRAFT', cost_bearer: 'CUSTOMER' }]}
        />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('cost-bearer-CUSTOMER')).toHaveTextContent(deWorkshop.costBearers.customerPays)
    expect(screen.getByRole('link', { name: 'Rechnung RE-D-83' })).toHaveAttribute('href', '/sales/invoices/inv-1')
    expect(screen.getByTestId('cost-bearer-WARRANTY')).toHaveTextContent(deWorkshop.costBearers.noDraft)
    expect(screen.getByTestId('cost-bearer-WARRANTY')).toHaveTextContent(deWorkshop.costBearers.payerMissing)
    expect(screen.getByTestId('cost-bearer-INTERNAL')).toHaveTextContent(deWorkshop.costBearers.internal)
  })

  it('says when the amounts are loading or unavailable and offers a reload', () => {
    const retry = vi.fn()
    const { rerender } = render(<CostBearerTotals view={{ status: 'loading' }} invoices={[]} />)
    expect(screen.getByRole('status')).toHaveTextContent(deWorkshop.costBearers.loading)
    rerender(<CostBearerTotals view={{ status: 'error', retry }} invoices={[]} />)
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.costBearers.retry }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('next step with open drafts (AUT-4047)', () => {
  const invoice = (cost_bearer: 'CUSTOMER' | 'WARRANTY', status: string) => ({ id: cost_bearer, cost_bearer, status })
  const step = (invoices: ReturnType<typeof invoice>[]) =>
    deriveNextStep({ order: { status: 'COMPLETED', tasks: [], invoices }, checkInOpen: false })

  it('names the open drafts once the customer invoice is issued', () => {
    expect(step([invoice('CUSTOMER', 'ISSUED'), invoice('WARRANTY', 'DRAFT')])).toEqual({
      kind: 'OPEN_DRAFTS',
      drafts: [invoice('WARRANTY', 'DRAFT')],
    })
  })

  it('keeps the billing step while the customer draft is open', () => {
    expect(step([invoice('CUSTOMER', 'DRAFT'), invoice('WARRANTY', 'DRAFT')])?.kind).toBe('READY_FOR_BILLING')
  })

  it('does not take a fully credited customer invoice for billed (AUT-4049)', () => {
    const credited = { ...invoice('CUSTOMER', 'ISSUED'), fully_credited_at: '2026-01-20T10:00:00.000Z' }
    const tasks = [{ status: 'DONE', lineItems: [{ type: 'LABOR' }] }]
    const next = deriveNextStep({
      order: { status: 'COMPLETED', tasks, invoices: [credited, invoice('WARRANTY', 'DRAFT')] },
      checkInOpen: false,
    })
    expect(next?.kind).toBe('READY_FOR_BILLING')
  })
})

describe('next step while the customer is not billed (AUT-4047)', () => {
  const drafts = [
    { id: 'w', cost_bearer: 'WARRANTY' as const, status: 'DRAFT' },
    { id: 'g', cost_bearer: 'GOODWILL' as const, status: 'DRAFT' },
  ]
  const kind = (lineItems: object[]) =>
    deriveNextStep({
      order: { status: 'COMPLETED', tasks: [{ status: 'DONE', lineItems }], invoices: drafts },
      checkInOpen: false,
    })?.kind

  it.each([
    ['a customer line', [{ costBearer: 'CUSTOMER' }, { costBearer: 'WARRANTY' }], 'READY_FOR_BILLING'],
    ['a customer share of goodwill', [{ costBearer: 'GOODWILL', customerSharePct: 50 }], 'READY_FOR_BILLING'],
    ['nothing for the customer', [{ costBearer: 'WARRANTY' }, { costBearer: 'GOODWILL' }], 'OPEN_DRAFTS'],
    ['only a cancelled customer part', [{ partExecutionStatus: 'CANCELLED' }, { costBearer: 'WARRANTY' }], 'OPEN_DRAFTS'],
  ])('with %s', (_case, lineItems, expected) => {
    expect(kind(lineItems)).toBe(expected)
  })
})
