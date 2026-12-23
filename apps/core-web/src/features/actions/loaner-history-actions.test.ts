import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { buildLoanerHistoryCsv, createLoanerHistoryActions } from './loaner-history-actions'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>

describe('loaner history actions (AUT-3984)', () => {
  it('exports planned and real times, leaving the return of an open loan empty', () => {
    const booking = {
      plannedFrom: '2026-03-10T07:00:00.000Z',
      plannedTo: '2026-03-12T17:00:00.000Z',
      handedOverAt: '2026-03-10T07:15:00.000Z',
      returnedAt: null,
      odometerOut: 1200,
      odometerIn: null,
      customer: { firstName: 'Pilot', lastName: 'Customer', companyName: null },
      loanerVehicle: { vehicle: { plate: 'W-LOAN 1' } },
      workshopOrder: { orderNumber: 'WO-1' },
    } as unknown as LoanerBooking

    const [header, row] = buildLoanerHistoryCsv([booking], t).split('\r\n')

    expect(header.split(';')).toHaveLength(9)
    expect(row.split(';')).toEqual([
      'W-LOAN 1',
      'Pilot Customer',
      expect.stringContaining('10.03.2026'),
      expect.stringContaining('12.03.2026'),
      expect.stringContaining('10.03.2026'),
      '',
      '1200',
      '',
      'WO-1',
    ])
  })

  it('prints only with an answer and exports only with a vehicle', () => {
    const [print, exportCsv] = createLoanerHistoryActions(t)
    expect(print.isEnabled({ vehicleId: 'v1', hasAnswer: false })).toBe(false)
    expect(exportCsv.isEnabled({ vehicleId: null, hasAnswer: false })).toBe(false)
    expect(exportCsv.isEnabled({ vehicleId: 'v1', hasAnswer: false })).toBe(true)

    const printSpy = vi.fn()
    vi.stubGlobal('print', printSpy)
    print.run({ vehicleId: 'v1', hasAnswer: true }, {})
    expect(printSpy).toHaveBeenCalledOnce()
    vi.unstubAllGlobals()
  })
})
