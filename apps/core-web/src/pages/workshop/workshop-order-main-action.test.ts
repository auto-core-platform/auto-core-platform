import { describe, expect, it } from 'vitest'
import type { NextStep } from '@/features/workshop/next-step'
import { workshopOrderMainAction, workshopOrderReason, type WorkshopMainActionInput, type WorkshopMainActionRights } from './workshop-order-main-action'

const ALL: WorkshopMainActionRights = { accept: true, checkIn: true, updateOrder: true, tasks: true, estimate: true, billing: true }
const MECHANIC: WorkshopMainActionRights = { ...ALL, accept: false, updateOrder: false, estimate: false, billing: false }
const ACCOUNTING: WorkshopMainActionRights = { accept: false, checkIn: false, updateOrder: false, tasks: false, estimate: false, billing: true }

const RUNNING: NextStep = { kind: 'WORK_RUNNING', done: 1, total: 3 }
const APPROVAL: NextStep = { kind: 'AWAITING_APPROVAL', since: null, estimateVersion: 2 }

function main(input: Partial<WorkshopMainActionInput>) {
  return workshopOrderMainAction({ status: 'IN_PROGRESS', step: RUNNING, invoiceOpenable: false, openTaskCount: 2, rights: ALL, ...input })
}

describe('workshopOrderMainAction', () => {
  it.each([
    ['planned', { status: 'SCHEDULED', step: { kind: 'WAITING_FOR_ARRIVAL' } }, 'accept'],
    ['Annahme with open check-in', { status: 'INTAKE', step: { kind: 'CHECK_IN_OPEN' } }, 'checkIn'],
    ['Annahme after the check-in', { status: 'INTAKE', step: { kind: 'WAITING_TO_START' } }, 'finish'],
    ['Annahme without a task', { status: 'INTAKE', step: { kind: 'WAITING_TO_START' }, openTaskCount: 0 }, 'addTask'],
    ['in work', {}, 'finish'],
    ['in work, check-in forgotten', { step: { kind: 'CHECK_IN_OPEN' } }, 'finish'],
    ['in work without a task', { step: { kind: 'NO_TASKS' }, openTaskCount: 0 }, 'addTask'],
    ['waiting for parts', { step: { kind: 'PARTS_MISSING', count: 2 } }, 'finish'],
    ['waiting for the approval', { step: APPROVAL }, 'openApproval'],
    ['above the approval', { step: { kind: 'OVER_APPROVAL', amount: 12, estimateVersion: 1 } }, 'openApproval'],
    ['car with the customer', { step: { kind: 'CAR_WITH_CUSTOMER', call: false } }, 'carArrival'],
    ['all tasks done', { step: { kind: 'READY_FOR_BILLING' }, openTaskCount: 0 }, 'checkout'],
    ['completed', { status: 'COMPLETED', step: { kind: 'READY_FOR_BILLING' }, openTaskCount: 0 }, 'checkout'],
    ['invoiced', { status: 'INVOICED', step: null, invoiceOpenable: true }, 'openInvoice'],
    ['credited, to be billed again', { status: 'INVOICED', step: null }, 'checkout'],
    ['cancelled', { status: 'CANCELLED', step: null }, null],
  ] as Array<[string, Partial<WorkshopMainActionInput>, string | null]>)('%s', (_name, input, expected) => {
    expect(main(input)).toBe(expected)
  })

  it('offers a mechanic only their own steps', () => {
    expect(main({ rights: MECHANIC })).toBe('finish')
    expect(main({ rights: MECHANIC, step: APPROVAL })).toBe('finish')
    expect(main({ rights: MECHANIC, step: { kind: 'CAR_WITH_CUSTOMER', call: true } })).toBeNull()
    expect(main({ rights: MECHANIC, status: 'SCHEDULED' })).toBeNull()
    expect(main({ rights: MECHANIC, status: 'COMPLETED', openTaskCount: 0 })).toBeNull()
    expect(main({ rights: MECHANIC, status: 'INVOICED', invoiceOpenable: true })).toBeNull()
  })

  it('leads accounting to the billing in every open state', () => {
    expect(main({ rights: ACCOUNTING })).toBe('checkout')
    expect(main({ rights: ACCOUNTING, step: APPROVAL })).toBe('checkout')
    expect(main({ rights: ACCOUNTING, status: 'COMPLETED', openTaskCount: 0 })).toBe('checkout')
  })
})

describe('workshopOrderReason', () => {
  it('says beside a main action only what the button does not say', () => {
    expect(workshopOrderReason({ status: 'INTAKE', step: { kind: 'CHECK_IN_OPEN' }, main: 'checkIn' })).toBeNull()
    expect(workshopOrderReason({ status: 'INTAKE', step: { kind: 'PARTS_MISSING', count: 7 }, main: 'finish' })).toBe('step')
    expect(workshopOrderReason({ status: 'INVOICED', step: null, main: 'openInvoice' })).toBeNull()
  })

  it('names a reason wherever there is no main action', () => {
    expect(workshopOrderReason({ status: 'CANCELLED', step: null, main: null })).toBe('cancelled')
    expect(workshopOrderReason({ status: 'INVOICED', step: null, main: null })).toBe('invoiced')
    expect(workshopOrderReason({ status: 'COMPLETED', step: { kind: 'READY_FOR_BILLING' }, main: null })).toBe('billingElsewhere')
    expect(workshopOrderReason({ status: 'SCHEDULED', step: { kind: 'WAITING_FOR_ARRIVAL' }, main: null })).toBe('step')
    expect(workshopOrderReason({ status: 'IN_PROGRESS', step: { kind: 'CAR_WITH_CUSTOMER', call: true }, main: null })).toBe('step')
  })
})

describe('workshopOrderMainAction after declined work (AUT-3886)', () => {
  const step: NextStep = { kind: 'FINISH_PENDING', taskId: 'worked' }

  it('offers the finish although no task is open, and says why', () => {
    const main = workshopOrderMainAction({ status: 'IN_PROGRESS', step, invoiceOpenable: false, openTaskCount: 0, rights: ALL })
    expect(main).toBe('finish')
    expect(workshopOrderReason({ status: 'IN_PROGRESS', step, main })).toBe('step')
  })

  it('does not offer it without the right to set tasks done', () => {
    expect(workshopOrderMainAction({ status: 'IN_PROGRESS', step, invoiceOpenable: false, openTaskCount: 0, rights: ACCOUNTING })).toBe('checkout')
  })
})
