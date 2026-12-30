import { describe, expect, it } from 'vitest'
import { invoiceMainStep, type InvoiceMainStep } from './invoice-main-step'

const next = (steps: InvoiceMainStep[], situation: { dueNow?: boolean; neverSent?: boolean; overdue?: boolean; loading?: boolean } = {}) =>
  invoiceMainStep({
    offered: {
      issueInOrder: steps.includes('issueInOrder'),
      switchSite: steps.includes('switchSite'),
      register: steps.includes('register'),
      send: steps.includes('send'),
      transfer: steps.includes('transfer'),
      handover: steps.includes('handover'),
    },
    dueNow: false,
    neverSent: false,
    overdue: false,
    loading: false,
    ...situation,
  })

describe('invoiceMainStep', () => {
  it.each<[string, InvoiceMainStep[], Parameters<typeof next>[1], InvoiceMainStep | null]>([
    ['a workshop draft is issued in its order', ['issueInOrder', 'switchSite'], {}, 'issueInOrder'],
    ['an invoice of another site needs that site first', ['switchSite', 'send'], { neverSent: true }, 'switchSite'],
    ['money due now comes before sending', ['register', 'send', 'transfer'], { dueNow: true, neverSent: true }, 'register'],
    ['an invoice that nobody got yet is sent', ['register', 'send', 'transfer'], { neverSent: true }, 'send'],
    ['a sent open invoice is paid at the register', ['register', 'send', 'transfer'], {}, 'register'],
    ['without a register the transfer is recorded', ['send', 'transfer'], {}, 'transfer'],
    ['due now without a register is sent first', ['send', 'transfer'], { dueNow: true, neverSent: true }, 'send'],
    ['an overdue invoice is paid, also when nobody got it', ['send', 'transfer'], { neverSent: true, overdue: true }, 'transfer'],
    ['an overdue invoice goes to the register', ['register', 'send', 'transfer'], { neverSent: true, overdue: true }, 'register'],
    ['an overdue invoice without a payment step has no main button', ['send'], { neverSent: true, overdue: true }, null],
    ['a paid car that is still here is handed over', ['send', 'handover'], {}, 'handover'],
    ['a paid and sent invoice has nothing left', ['send'], {}, null],
  ])('%s', (_name, steps, situation, expected) => {
    expect(next(steps, situation)).toBe(expected)
  })

  it('skips a step the member may not run', () => {
    expect(next(['transfer'], { neverSent: true })).toBe('transfer')
    expect(next([], { dueNow: true, neverSent: true })).toBeNull()
  })

  it('waits for payments and deliveries, but not for the steps that need neither', () => {
    expect(next(['register', 'send', 'transfer'], { neverSent: true, loading: true })).toBeNull()
    expect(next(['switchSite', 'send'], { loading: true })).toBe('switchSite')
  })
})
