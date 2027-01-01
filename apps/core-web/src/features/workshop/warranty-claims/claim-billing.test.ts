import { describe, expect, it } from 'vitest'
import type { WarrantyClaim, WorkshopOrder, WorkshopTask } from '@/api/types'
import {
  claimedTasks,
  claimOutcome,
  claimStatusKey,
  differenceBearerOptions,
  findPartialClaims,
  partialApproval,
  findClaimBillingIssues,
  isAlreadyBilled,
  payerBlock,
  payerOptions,
  tasksToSwitch,
  type OrderBilling,
} from './claim-billing'

function task(id: string, costBearer: string, lines: Array<Record<string, unknown>>): WorkshopTask {
  return {
    id,
    title: `Task ${id}`,
    cost_bearer: costBearer,
    lineItems: lines.map((line) => ({ qty: 1, ...line })),
  } as unknown as WorkshopTask
}

function claim(overrides: Partial<WarrantyClaim> & { lineIds?: string[] }): WarrantyClaim {
  const { lineIds = ['pump'], ...rest } = overrides
  return {
    id: 'claim-1',
    type: 'GARANTIE',
    status: 'APPROVED',
    decisionOutcome: 'APPROVED',
    createdAt: '2026-10-10T08:00:00.000Z',
    lines: lineIds.map((id) => ({ workshopTaskLineItemId: id })),
    ...rest,
  } as unknown as WarrantyClaim
}

const pumpTask = (bearer: string) => task('t1', bearer, [{ id: 'pump', unitPrice: 360 }])
const otherTask = task('t2', 'CUSTOMER', [{ id: 'oil', unitPrice: 120 }])

const issues = (
  tasks: WorkshopTask[],
  claims: WarrantyClaim[],
  options: { splitEnabled?: boolean; order?: OrderBilling; invoices?: WorkshopOrder['invoices'] } = {},
) =>
  findClaimBillingIssues({
    tasks,
    claims,
    splitEnabled: options.splitEnabled ?? true,
    order: options.order ?? { invoices: options.invoices },
  })

describe('findClaimBillingIssues (AUT-4204)', () => {
  it('names task and amount when an approved claim is still billed to the customer', () => {
    expect(issues([pumpTask('CUSTOMER'), otherTask], [claim({})])).toEqual([
      expect.objectContaining({ taskTitle: 'Task t1', amountCents: 36000, kind: 'approved', payer: 'CUSTOMER' }),
    ])
  })

  it('is silent when the cost bearer fits the approval', () => {
    expect(issues([pumpTask('WARRANTY')], [claim({})])).toEqual([])
    expect(issues([pumpTask('GOODWILL')], [claim({ type: 'KULANZ' })])).toEqual([])
  })

  it('warns when a rejected claim is still billed to the manufacturer', () => {
    const rejected = claim({ type: 'KULANZ', status: 'REJECTED', decisionOutcome: 'REJECTED' })
    expect(issues([pumpTask('GOODWILL')], [rejected])).toEqual([
      expect.objectContaining({ kind: 'rejected', payer: 'GOODWILL', amountCents: 36000 }),
    ])
    expect(issues([pumpTask('CUSTOMER')], [rejected])).toEqual([])
  })

  it('warns about a claim that is still open, whoever pays', () => {
    for (const status of ['DRAFT', 'SUBMITTED_EXTERNALLY'] as const) {
      const open = claim({ status, decisionOutcome: null })
      expect(issues([pumpTask('WARRANTY')], [open])).toEqual([expect.objectContaining({ kind: 'open' })])
    }
  })

  it('keeps the decision of a closed claim and ignores one closed without a decision', () => {
    const closed = claim({ status: 'CLOSED' })
    expect(issues([pumpTask('CUSTOMER')], [closed])).toHaveLength(1)
    expect(issues([pumpTask('CUSTOMER')], [{ ...closed, decisionOutcome: null }])).toEqual([])
  })

  it('lets a newer claim on the same line replace the older decision', () => {
    const older = claim({ status: 'CLOSED', decisionOutcome: 'REJECTED' })
    const newer = claim({ id: 'claim-2', createdAt: '2026-10-11T08:00:00.000Z' })
    expect(issues([pumpTask('WARRANTY')], [newer, older])).toEqual([])
  })

  it('counts every line as the customer\'s while split invoicing is off', () => {
    expect(issues([pumpTask('WARRANTY')], [claim({})], { splitEnabled: false })).toEqual([
      expect.objectContaining({ payer: 'CUSTOMER' }),
    ])
  })

  it('leaves lines on an issued invoice and cancelled lines alone, but not those on a draft', () => {
    const invoice = (status: string) =>
      [{ id: 'inv', status, cost_bearer: 'CUSTOMER' }] as WorkshopOrder['invoices']
    expect(issues([pumpTask('CUSTOMER')], [claim({})], { invoices: invoice('ISSUED') })).toEqual([])
    expect(issues([pumpTask('CUSTOMER')], [claim({})], { invoices: invoice('DRAFT') })).toHaveLength(1)
    const cancelled = task('t1', 'CUSTOMER', [{ id: 'pump', unitPrice: 360, partExecutionStatus: 'CANCELLED' }])
    expect(issues([cancelled], [claim({})])).toEqual([])
  })
})

describe('billing again after a full credit note (AUT-4049)', () => {
  const credited = [
    { id: 'inv', status: 'ISSUED', cost_bearer: 'CUSTOMER', fully_credited_at: '2026-12-20T08:00:00.000Z' },
  ] as WorkshopOrder['invoices']

  it('warns again, because the credited lines go on the next invoice', () => {
    expect(issues([pumpTask('CUSTOMER')], [claim({})], { invoices: credited })).toHaveLength(1)
  })

  it('offers the payer of the credited invoice and lets the lines move', () => {
    const onCustomer = claimedTasks(claim({}), [pumpTask('CUSTOMER')], true)
    const onGoodwill = claimedTasks(claim({}), [pumpTask('GOODWILL')], true)
    expect(isAlreadyBilled({ invoices: credited }, onCustomer)).toBe(false)
    expect(payerBlock({ invoices: credited }, onGoodwill, 'CUSTOMER')).toBeNull()
  })
})

describe('later billing rounds (AUT-4049)', () => {
  const invoice = (cost_bearer: string, extra: Record<string, unknown> = {}) => ({
    id: `inv-${cost_bearer}`,
    status: 'ISSUED',
    cost_bearer,
    billing_round: 0,
    ...extra,
  })
  const supplementary = {
    billing_round: 1,
    billedLineItemIds: ['oil'],
    invoices: [invoice('CUSTOMER')],
  } as OrderBilling

  it('warns and offers the switch for a line added after a supplementary billing', () => {
    expect(issues([pumpTask('CUSTOMER')], [claim({})], { order: supplementary })).toHaveLength(1)
    const claimed = claimedTasks(claim({}), [pumpTask('CUSTOMER')], true, supplementary.billedLineItemIds)
    expect(isAlreadyBilled(supplementary, claimed)).toBe(false)
    expect(payerBlock(supplementary, claimed, 'WARRANTY')).toBeNull()
  })

  it('neither warns nor switches for a line that an earlier round billed', () => {
    const order = { ...supplementary, billedLineItemIds: ['pump'] }
    expect(issues([pumpTask('CUSTOMER')], [claim({})], { order })).toEqual([])
    const claimed = claimedTasks(claim({}), [pumpTask('CUSTOMER')], true, order.billedLineItemIds)
    expect(isAlreadyBilled(order, claimed)).toBe(true)
  })

  it('lets the customer take over after the goodwill invoice was credited', () => {
    const order = {
      billing_round: 1,
      billedLineItemIds: ['oil'],
      invoices: [invoice('CUSTOMER'), invoice('GOODWILL', { fully_credited_at: '2026-01-01T00:00:00.000Z' })],
    } as OrderBilling
    const claimed = claimedTasks(claim({}), [pumpTask('GOODWILL')], true, order.billedLineItemIds)
    expect(isAlreadyBilled(order, claimed)).toBe(false)
    expect(payerBlock(order, claimed, 'CUSTOMER')).toBeNull()
  })
})

describe('payer prompt data (AUT-4204)', () => {
  const mixed = task('t1', 'CUSTOMER', [
    { id: 'pump', unitPrice: 360 },
    { id: 'extra', unitPrice: 40 },
    { id: 'own', unitPrice: 10, costBearer: 'INTERNAL' },
  ])

  it('sums the claimed and the unclaimed lines of each claimed task', () => {
    const [claimed] = claimedTasks(claim({ lineIds: ['pump', 'own'] }), [mixed, otherTask], true)
    expect(claimed).toMatchObject({ taskId: 't1', claimedCents: 37000, otherCents: 4000 })
  })

  it('switches only tasks where the task bearer changes something', () => {
    const claimed = claimedTasks(claim({ lineIds: ['pump'] }), [mixed], true)
    expect(tasksToSwitch(claimed, 'WARRANTY')).toHaveLength(1)
    expect(tasksToSwitch(claimed, 'CUSTOMER')).toEqual([])
    // A line with its own bearer does not follow the task.
    expect(tasksToSwitch(claimedTasks(claim({ lineIds: ['own'] }), [mixed], true), 'WARRANTY')).toEqual([])
  })

  it('refuses a payer whose invoice has left the draft state', () => {
    const claimed = claimedTasks(claim({}), [pumpTask('GOODWILL')], true)
    const invoices = [
      { id: 'inv-c', status: 'ISSUED', cost_bearer: 'CUSTOMER' },
      { id: 'inv-g', status: 'DRAFT', cost_bearer: 'GOODWILL' },
    ] as WorkshopOrder['invoices']
    expect(payerBlock({ invoices }, claimed, 'CUSTOMER')).toBe('invoiced')
    expect(payerBlock({ invoices }, claimed, 'INTERNAL')).toBeNull()
    expect(payerBlock({ invoices }, claimed, 'GOODWILL')).toBeNull()
  })

  it('refuses a payer that a line with its own bearer cannot reach', () => {
    const claimed = claimedTasks(claim({ lineIds: ['pump', 'own'] }), [mixed], true)
    expect(payerBlock({}, claimed, 'WARRANTY')).toBe('ownBearer')
    expect(payerBlock({}, claimedTasks(claim({ lineIds: ['own'] }), [mixed], true), 'INTERNAL')).toBeNull()
  })

  it('offers the claim bearer on approval and the alternatives on rejection', () => {
    expect(payerOptions('GARANTIE', 'APPROVED')).toEqual(['WARRANTY'])
    expect(payerOptions('KULANZ', 'APPROVED')).toEqual(['GOODWILL'])
    expect(payerOptions('KULANZ', 'REJECTED')).toEqual(['CUSTOMER', 'INTERNAL'])
  })

  it('reads the decision from the status or the kept outcome', () => {
    expect(claimOutcome({ status: 'REJECTED', decisionOutcome: null })).toBe('REJECTED')
    expect(claimOutcome({ status: 'CLOSED', decisionOutcome: 'APPROVED' })).toBe('APPROVED')
    expect(claimOutcome({ status: 'DRAFT', decisionOutcome: null })).toBeNull()
  })
})

describe('line discounts (AUT-4792)', () => {
  it.each([
    ['a percent discount', { lineDiscountPercent: 10 }, 18000],
    ['a flat discount', { lineDiscountAmount: 15 }, 18500],
    ['no discount', {}, 20000],
  ])('warns and prompts for the payer with the net of a line with %s', (_name, discount, cents) => {
    const line = { qty: 2, unitPrice: 100, ...discount }
    const discounted = task('t1', 'CUSTOMER', [
      { id: 'pump', ...line },
      { id: 'extra', ...line },
    ])

    expect(issues([discounted], [claim({})])).toEqual([expect.objectContaining({ amountCents: cents })])
    expect(claimedTasks(claim({}), [discounted], true)).toEqual([
      expect.objectContaining({ claimedCents: cents, otherCents: cents }),
    ])
  })
})

describe('partial approval (AUT-4229)', () => {
  const partly = (overrides: Parameters<typeof claim>[0] = {}) =>
    claim({ claimedAmountNet: '1200.00', approvedAmountNet: '840.00', differenceBearer: 'CUSTOMER', ...overrides })
  const twoLines = (first: string, second: string) => [
    task('t1', first, [{ id: 'pump', unitPrice: 840 }]),
    task('t2', second, [{ id: 'hours', unitPrice: 360 }]),
  ]
  const lineIds = ['pump', 'hours']

  it('works in cents and reads only an approval that promises less', () => {
    expect(partialApproval(partly({ approvedAmountNet: '839.99' }))?.differenceCents).toBe(36001)
    expect(partialApproval(partly({ approvedAmountNet: '1200.00' }))).toBeNull()
    expect(partialApproval(partly({ approvedAmountNet: null }))).toBeNull()
    expect(partialApproval(partly({ status: 'REJECTED', decisionOutcome: 'REJECTED' }))).toBeNull()
    expect(claimStatusKey(partly())).toBe('PARTIALLY_APPROVED')
    expect(claimStatusKey(partly({ status: 'CLOSED' }))).toBe('CLOSED')
  })

  it('offers no goodwill bearer on a goodwill claim', () => {
    expect(differenceBearerOptions('KULANZ')).toEqual(['CUSTOMER', 'INTERNAL'])
    expect(differenceBearerOptions('GARANTIE')).toEqual(['CUSTOMER', 'GOODWILL', 'INTERNAL'])
  })

  it('accepts lines split between the manufacturer and the bearer', () => {
    expect(issues(twoLines('WARRANTY', 'CUSTOMER'), [partly({ lineIds })])).toEqual([])
  })

  it('still warns when the manufacturer takes none of the claimed lines', () => {
    expect(issues(twoLines('CUSTOMER', 'CUSTOMER'), [partly({ lineIds })])).toHaveLength(2)
    expect(issues(twoLines('WARRANTY', 'CUSTOMER'), [partly({ lineIds })], { splitEnabled: false })).toHaveLength(2)
  })

  it('lists a partial claim until every claimed line is billed', () => {
    const claims = [partly({ lineIds })]
    const partial = (order: Parameters<typeof findPartialClaims>[0]['order']) =>
      findPartialClaims({ tasks: twoLines('WARRANTY', 'CUSTOMER'), claims, splitEnabled: true, order })
    const issued = (cost_bearer: 'WARRANTY' | 'CUSTOMER') => ({ id: cost_bearer, status: 'ISSUED' as const, cost_bearer })
    expect(partial({ billedLineItemIds: ['pump'] })).toEqual(claims)
    expect(partial({ billedLineItemIds: lineIds })).toEqual([])
    expect(partial({ invoices: [issued('WARRANTY')] })).toEqual(claims)
    expect(partial({ invoices: [issued('WARRANTY'), issued('CUSTOMER')] })).toEqual([])
  })
})
