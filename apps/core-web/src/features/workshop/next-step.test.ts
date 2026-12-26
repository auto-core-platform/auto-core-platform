import { describe, expect, it } from 'vitest'
import { deriveNextStep, type NextStepInput } from './next-step'

type Estimate = NonNullable<NextStepInput['estimate']>

const task = (status: string, lines: Array<{ type: string; partExecutionStatus: string }> = []) => ({ status, lineItems: lines })
const sent = { id: 'v1', version: 1, status: 'SENT', sent_at: '2026-12-17T08:00:00.000Z', total_gross: '216.00' }
const approved = { id: 'v1', version: 1, status: 'APPROVED', sent_at: null, total_gross: '216.00' }
const estimate = (versions: object[], current: string | null = null, told: string | null = null) =>
  ({
    versions,
    current_total_gross: current,
    overrun_warning: told === null ? null : { notified_amount_gross: told },
  }) as unknown as Estimate
const derive = (status: string, tasks: Array<ReturnType<typeof task>> = [], rest: Partial<NextStepInput> = {}) =>
  deriveNextStep({ order: { status, tasks }, checkInOpen: false, ...rest })

describe('deriveNextStep (AUT-2720)', () => {
  it('has no step for invoiced, cancelled and unknown statuses', () => {
    for (const status of ['INVOICED', 'CANCELLED', 'WHATEVER']) {
      expect(derive(status, [task('DONE')], { checkInOpen: true })).toBeNull()
    }
  })

  it('1: open check-in comes first in Annahme and In Arbeit, even with an estimate waiting', () => {
    expect(derive('INTAKE', [], { checkInOpen: true })).toEqual({ kind: 'CHECK_IN_OPEN' })
    expect(derive('IN_PROGRESS', [task('DONE')], { checkInOpen: true, estimate: estimate([sent]) })).toEqual({ kind: 'CHECK_IN_OPEN' })
  })

  it('ignores an open check-in outside Annahme and In Arbeit', () => {
    expect(derive('SCHEDULED', [], { checkInOpen: true })).toEqual({ kind: 'WAITING_FOR_ARRIVAL' })
    expect(derive('COMPLETED', [task('DONE')], { checkInOpen: true })).toEqual({ kind: 'READY_FOR_BILLING' })
  })

  it('2: a sent, unapproved estimate waits for the customer since its send time', () => {
    expect(derive('IN_PROGRESS', [task('DONE')], { estimate: estimate([sent]) })).toEqual({
      kind: 'AWAITING_APPROVAL',
      since: new Date('2026-12-17T08:00:00.000Z'),
      estimateVersion: 1,
    })
    expect(derive('SCHEDULED', [], { estimate: estimate([{ ...sent, sent_at: null }]) })).toMatchObject({ kind: 'AWAITING_APPROVAL', since: null })
  })

  it('2: takes the newest sent version and ignores drafts, declined and superseded ones', () => {
    const versions = [{ ...sent, version: 1 }, { ...sent, version: 2 }, { ...sent, version: 3, status: 'DRAFT' }]
    expect(derive('INTAKE', [], { estimate: estimate(versions) })).toMatchObject({ estimateVersion: 2 })
    expect(derive('INTAKE', [], { estimate: estimate([{ ...sent, status: 'DECLINED' }]) })).toEqual({ kind: 'WAITING_TO_START' })
  })

  it('3: over-approval when the customer was not told the amount, ahead of parts and billing', () => {
    const over = estimate([approved], '336.00')
    expect(derive('COMPLETED', [task('DONE')], { estimate: over })).toEqual({ kind: 'OVER_APPROVAL', amount: 120, estimateVersion: 1 })
  })

  it('3: no over-approval at or below the approval or once the customer was told', () => {
    expect(derive('IN_PROGRESS', [task('DONE')], { estimate: estimate([approved], '216.00') })).toEqual({ kind: 'READY_FOR_BILLING' })
    expect(derive('IN_PROGRESS', [task('DONE')], { estimate: estimate([approved], '336.00', '336.00') })).toEqual({ kind: 'READY_FOR_BILLING' })
  })

  it('3: approval pending beats over-approval', () => {
    const both = estimate([approved, { ...sent, version: 2 }], '336.00')
    expect(derive('IN_PROGRESS', [], { estimate: both })).toMatchObject({ kind: 'AWAITING_APPROVAL', estimateVersion: 2 })
  })

  it('4: counts open part lines of tasks that are not done', () => {
    const tasks = [
      task('IN_PROGRESS', [
        { type: 'PART', partExecutionStatus: 'REQUESTED' },
        { type: 'PART', partExecutionStatus: 'PENDING_PICK' },
        { type: 'PART', partExecutionStatus: 'STAGED' },
        { type: 'LABOR', partExecutionStatus: 'REQUESTED' },
      ]),
      task('DONE', [{ type: 'PART', partExecutionStatus: 'REQUESTED' }]),
    ]
    expect(derive('IN_PROGRESS', tasks)).toEqual({ kind: 'PARTS_MISSING', count: 2 })
  })

  it('5: ready for billing when every task is done, or the order is completed', () => {
    expect(derive('IN_PROGRESS', [task('DONE'), task('DONE')])).toEqual({ kind: 'READY_FOR_BILLING' })
    expect(derive('COMPLETED', [])).toEqual({ kind: 'READY_FOR_BILLING' })
  })

  it('neutral lines without action', () => {
    expect(derive('IN_PROGRESS', [task('DONE'), task('IN_PROGRESS'), task('NOT_STARTED')])).toEqual({ kind: 'WORK_RUNNING', done: 1, total: 3 })
    expect(derive('IN_PROGRESS', [])).toEqual({ kind: 'NO_TASKS' })
    expect(derive('SCHEDULED', [task('NOT_STARTED')])).toEqual({ kind: 'WAITING_FOR_ARRIVAL' })
    expect(derive('INTAKE', [task('NOT_STARTED')])).toEqual({ kind: 'WAITING_TO_START' })
  })

  it('works without tasks data and without an estimate', () => {
    expect(deriveNextStep({ order: { status: 'IN_PROGRESS' }, checkInOpen: false })).toEqual({ kind: 'NO_TASKS' })
  })
})

describe('deriveNextStep with the car at the customer (AUT-4621)', () => {
  const away = { status: 'IN_PROGRESS', car_with_customer_since: new Date().toISOString(), tasks: [] }

  it('asks to call the customer while no visit is planned', () => {
    expect(deriveNextStep({ order: away, checkInOpen: true })).toEqual({ kind: 'CAR_WITH_CUSTOMER', call: true })
  })

  it('only names the absent car once a visit is planned', () => {
    const planned = { ...away, scheduledStartAt: new Date().toISOString() }
    expect(deriveNextStep({ order: planned, checkInOpen: false })).toEqual({ kind: 'CAR_WITH_CUSTOMER', call: false })
  })
})
