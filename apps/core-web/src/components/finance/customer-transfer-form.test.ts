import { describe, expect, it } from 'vitest'
import {
  allocateOldestFirst,
  customerTransferBlocker,
  distributedAmount,
  toAllocations,
} from './customer-transfer-form'

const candidates = [
  { invoiceId: 'old', invoiceNumber: 'RE-1', dueDate: '2000-01-01', outstanding: '100.00' },
  { invoiceId: 'mid', invoiceNumber: 'RE-2', dueDate: '2000-02-01', outstanding: '50.50' },
  { invoiceId: 'new', invoiceNumber: 'RE-3', dueDate: '2000-03-01', outstanding: '20.00' },
]
const today = '2000-04-01'
const values = (amount: string, shares = allocateOldestFirst(amount, candidates)) => ({
  date: today,
  amount,
  reference: 'Ref',
  shares,
})

describe('customer transfer allocation (AUT-4208)', () => {
  it('fills the oldest invoices first and leaves the rest empty', () => {
    expect(allocateOldestFirst('120,00', candidates)).toEqual({ old: '100,00', mid: '20,00' })
    expect(allocateOldestFirst('170,50', candidates)).toEqual({ old: '100,00', mid: '50,50', new: '20,00' })
    expect(allocateOldestFirst('', candidates)).toEqual({})
  })

  it('sends only the invoices that get money, and sums them', () => {
    const shares = { old: '100,00', mid: '0', new: '' }
    expect(toAllocations(shares, candidates)).toEqual([{ invoiceId: 'old', amount: '100.00' }])
    expect(distributedAmount(shares, candidates)).toBe(100)
  })

  it.each([
    ['', {}, 'amount'],
    ['abc', {}, 'amountFormat'],
    ['170,51', {}, 'amountAboveOpen'],
    ['10,00', { old: 'x' }, 'shareFormat'],
    ['60,00', { mid: '60,00' }, 'shareTooHigh'],
    ['60,00', { old: '59,99' }, 'sum'],
    ['60,00', { old: '30,00', mid: '30,00' }, null],
  ])('amount %j with shares %j is blocked by %j', (amount, shares, blocker) => {
    expect(customerTransferBlocker(values(amount, shares), today, candidates)).toBe(blocker)
  })

  it('needs a booking date that is not in the future and a reference', () => {
    expect(customerTransferBlocker({ ...values('1,00'), date: '2000-04-02' }, today, candidates)).toBe('date')
    expect(customerTransferBlocker({ ...values('1,00'), reference: '  ' }, today, candidates)).toBe('reference')
  })
})
