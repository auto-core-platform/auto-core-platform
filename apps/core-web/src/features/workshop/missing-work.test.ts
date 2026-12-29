import { describe, expect, it } from 'vitest'
import type { WorkshopTask } from '@/api/types'
import { actualHoursNow, billedHours, clockedHours, plannedHours } from './clocked-time'
import { missingWork } from './missing-work'

const NOW = Date.parse('2026-01-05T12:00:00.000Z')
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const labor = (id: string, qty: number, extra: object = {}) => ({ id, type: 'LABOR', qty, unitPrice: 50, ...extra })
const task = (id: string, extra: object) => ({ id, title: id, lineItems: [], ...extra }) as unknown as WorkshopTask

describe('clocked time (AUT-4060)', () => {
  it('counts a running entry up to now on top of the closed time', () => {
    expect(clockedHours(task('a', { trackedHours: 0.5, runningStartedAt: [minutesAgo(75)] }), NOW)).toBe(1.75)
  })

  it('keeps hours entered by hand as Ist and counts a fixed price per unit', () => {
    const manual = task('a', { trackedHours: 3, lineItems: [labor('l', 2, { actualHours: 1, isFixedPrice: true, standardAw: 0.5 })] })
    expect([actualHoursNow(manual, NOW), billedHours(manual), plannedHours(manual)]).toEqual([1, 1, 1])
  })
})

describe('missingWork (AUT-4060)', () => {
  it('names time without a labor line and more clocked than billed', () => {
    const rows = missingWork([
      task('noLine', { runningStartedAt: [minutesAgo(75)] }),
      task('over', { trackedHours: 2.5, lineItems: [labor('l1', 1)] }),
    ], undefined, NOW)
    expect(rows).toEqual([
      { taskId: 'noLine', title: 'noLine', kind: 'noLine', clocked: 1.25, billed: 0, running: true, applyLineId: null },
      { taskId: 'over', title: 'over', kind: 'overBilled', clocked: 2.5, billed: 1, running: false, applyLineId: 'l1' },
    ])
  })

  it('stays empty when the bill covers the time, for a fixed price and without time', () => {
    expect(missingWork([
      task('covered', { trackedHours: 1, lineItems: [labor('l1', 1)] }),
      task('flat', { trackedHours: 3, lineItems: [labor('l2', 1, { isFixedPrice: true })] }),
      task('idle', { lineItems: [labor('l3', 1)] }),
    ], undefined, NOW)).toEqual([])
  })

  it('offers no "Übernehmen" for several labor lines or a line an earlier invoice billed', () => {
    const rows = missingWork([
      task('two', { trackedHours: 3, lineItems: [labor('l1', 1), labor('l2', 1)] }),
      task('invoiced', { trackedHours: 3, lineItems: [labor('l3', 1)] }),
    ], ['l3'], NOW)
    expect(rows.map((row) => row.applyLineId)).toEqual([null, null])
  })
})
