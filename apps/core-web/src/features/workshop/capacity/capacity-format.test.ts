// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n'
import { describeCellHours, formatChipTime, formatHours, openOrderHours } from './capacity-format'

describe('capacity-format', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('de')
  })

  it('formats hours with at most two decimals', () => {
    expect(formatHours(2.5)).toBe('2,5 h')
    expect(formatHours(3)).toBe('3 h')
    expect(formatHours(1.13)).toBe('1,13 h')
  })

  it('describes the free-hours state of a cell', () => {
    expect(
      describeCellHours({ capacityHours: 9.5, bookedHours: 6.5, freeHours: 3, isOverbooked: false, overloadHours: 0 }),
    ).toBe(i18n.t('capacity.cell.free', { ns: 'workshop', hours: '3 h' }))
    expect(
      describeCellHours({ capacityHours: 9.5, bookedHours: 9.5, freeHours: 0, isOverbooked: false, overloadHours: 0 }),
    ).toBe(i18n.t('capacity.cell.fullyBooked', { ns: 'workshop' }))
    expect(
      describeCellHours({ capacityHours: 9.5, bookedHours: 8, freeHours: 1.5, isOverbooked: true, overloadHours: 0.5 }),
    ).toBe(i18n.t('capacity.cell.overbooked', { ns: 'workshop', hours: '0,5 h' }))
    expect(
      describeCellHours({ capacityHours: 0, bookedHours: 0, freeHours: 0, isOverbooked: false, overloadHours: 0 }),
    ).toBe(i18n.t('capacity.cell.closed', { ns: 'workshop' }))
    expect(
      describeCellHours({ capacityHours: 0, bookedHours: 0, freeHours: 0, isOverbooked: true, overloadHours: 2 }, 2),
    ).toBe(i18n.t('capacity.cell.closedWithOrdersMany', { ns: 'workshop', count: 2 }))
  })

  it('shows a planned start in the site timezone and nothing for unscheduled work', () => {
    expect(formatChipTime('2026-10-12T06:00:00.000Z', 'Europe/Vienna')).toBe('08:00')
    expect(formatChipTime(null, 'Europe/Vienna')).toBeNull()
  })
})

describe('openOrderHours (AUT-3827)', () => {
  it('leaves finished orders out of the hours still open', () => {
    const orders = [
      { status: 'SCHEDULED', plannedLaborHours: 0.1 },
      { status: 'INTAKE', plannedLaborHours: 0.2 },
      { status: 'COMPLETED', plannedLaborHours: 4 },
      { status: 'INVOICED', plannedLaborHours: 3 },
    ]
    expect(openOrderHours(orders)).toBe(0.3)
  })
})
