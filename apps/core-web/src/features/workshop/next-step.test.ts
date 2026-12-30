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
    // The server flags the order over the threshold while the customer was not told (ADR-0025).
    deviates: current !== null && told !== current && Number(current) > 216 * 1.15,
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

  it('3: no over-approval below the threshold of the server, only the footer names the amount', () => {
    expect(derive('IN_PROGRESS', [task('DONE')], { estimate: estimate([approved], '217.00') })).toEqual({ kind: 'READY_FOR_BILLING' })
  })

  it('3: approval pending beats over-approval', () => {
    const both = estimate([approved, { ...sent, version: 2 }], '336.00')
    expect(derive('IN_PROGRESS', [], { estimate: both })).toMatchObject({ kind: 'AWAITING_APPROVAL', estimateVersion: 2 })
  })

  const part = (id: string, partExecutionStatus: string, type = 'PART') => ({ id, type, partExecutionStatus })
  const partTasks = [
    task('IN_PROGRESS', [part('a', 'REQUESTED'), part('b', 'PENDING_PICK'), part('c', 'STAGED'), part('d', 'REQUESTED', 'LABOR')]),
    task('DONE', [part('e', 'REQUESTED')]),
  ]

  it.each([
    ['missing', ['a', 'e'], { kind: 'PARTS_MISSING', count: 1 }],
    ['all on the shelf', [], { kind: 'PARTS_TO_PICK', count: 2 }],
    ['unknown supply', null, { kind: 'PARTS_OPEN', count: 2 }],
  ])('parts %s', (_name, missing, expected) => {
    expect(derive('IN_PROGRESS', partTasks, { missingPartLineIds: missing && new Set(missing) })).toEqual(expected)
  })

  it('waits for the customer since the longest waiting task', () => {
    const waiting = (status_changed_at?: string) => ({ status: 'WAITING_CUSTOMER', status_changed_at })
    const tasks = [waiting('2026-12-20T10:00:00.000Z'), waiting('2026-12-19T10:00:00.000Z'), waiting()]
    expect(deriveNextStep({ order: { status: 'IN_PROGRESS', tasks }, checkInOpen: false })).toEqual({
      kind: 'WAITING_CUSTOMER',
      since: new Date('2026-12-19T10:00:00.000Z'),
    })
  })

  // Each row adds one cause in front of the ones below it: the order of the steps.
  const everything = {
    checkInOpen: true,
    openFindings: 1,
    estimate: estimate([approved, { ...sent, version: 2 }], '336.00'),
    missing: ['a'],
    waiting: true,
  }
  it.each([
    ['CHECK_IN_OPEN', {}],
    ['OPEN_FINDING', { checkInOpen: false }],
    ['AWAITING_APPROVAL', { checkInOpen: false, openFindings: 0 }],
    ['OVER_APPROVAL', { checkInOpen: false, openFindings: 0, estimate: estimate([approved], '336.00') }],
    ['WAITING_CUSTOMER', { checkInOpen: false, openFindings: 0, estimate: null }],
    ['PARTS_MISSING', { checkInOpen: false, openFindings: 0, estimate: null, waiting: false }],
    ['PARTS_TO_PICK', { checkInOpen: false, openFindings: 0, estimate: null, waiting: false, missing: [] }],
  ])('order of the steps: %s', (kind, change) => {
    const { waiting, missing, ...input } = { ...everything, ...change }
    const tasks = [...partTasks, ...(waiting ? [task('WAITING_CUSTOMER')] : [])]
    expect(derive('IN_PROGRESS', tasks, { ...input, missingPartLineIds: new Set(missing) })?.kind).toBe(kind)
  })

  it.each([
    ['WORK_RUNNING', [task('IN_PROGRESS')]],
    ['READY_FOR_BILLING', [task('DONE')]],
  ])('order of the steps without any wait: %s', (kind, tasks) => {
    expect(derive('IN_PROGRESS', tasks, { missingPartLineIds: new Set<string>() })?.kind).toBe(kind)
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

describe('deriveNextStep with parts and the car at the customer (AUT-4742)', () => {
  const lineItems = [{ id: 'a', type: 'PART', partExecutionStatus: 'PENDING_PICK' }]
  const away = { status: 'IN_PROGRESS', car_with_customer_since: new Date().toISOString(), tasks: [{ status: 'IN_PROGRESS', lineItems }] }

  it.each([
    [[], true],
    [['a'], false],
    [null, false],
  ])('missing %o: call the customer %s', (missing, call) => {
    const step = deriveNextStep({ order: away, checkInOpen: false, missingPartLineIds: missing && new Set(missing) })
    expect(step).toEqual({ kind: 'CAR_WITH_CUSTOMER', call })
  })
})

describe('deriveNextStep after declined work (AUT-3886)', () => {
  const declined = { id: 'oil', status: 'DONE', customer_declined_at: '2026-10-12T08:00:00.000Z' }
  const worked = { id: 'brakes', status: 'DONE', customer_declined_at: null }
  const step = (status: string, tasks: Array<typeof declined | typeof worked>) => deriveNextStep({ order: { status, tasks }, checkInOpen: false })

  it('asks to finish an order whose work is done but that is still in progress', () => {
    expect(step('IN_PROGRESS', [declined, worked])).toEqual({ kind: 'FINISH_PENDING', taskId: 'brakes' })
  })

  it('leads to billing once completed, or when nothing was declined', () => {
    expect(step('COMPLETED', [declined, worked])).toEqual({ kind: 'READY_FOR_BILLING' })
    expect(step('IN_PROGRESS', [worked])).toEqual({ kind: 'READY_FOR_BILLING' })
  })
})
