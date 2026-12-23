import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/lib/i18n'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { WorkshopOrderFilterMarks } from './WorkshopOrderFilterMarks'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('de')
})

const marks = (filters: { field: string; value: string }[]) => {
  render(<WorkshopOrderFilterMarks filters={filters} onRemove={vi.fn()} />)
  return screen.queryAllByRole('button').map((button) => button.textContent)
}

describe('WorkshopOrderFilterMarks (AUT-2869)', () => {
  it.each([
    ['de', ['Status: Offen', 'Geplant vor: heute']],
    ['en', ['Status: Open', 'Scheduled before: today']],
  ])('WHEN the overdue link is open in %s THEN both filters are named', async (language, expected) => {
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
    await i18n.changeLanguage(language)
    expect(
      marks([
        { field: 'statuses', value: 'SCHEDULED,INTAKE,IN_PROGRESS' },
        { field: 'scheduled_before', value: 'today' },
      ]),
    ).toEqual(expected)
  })

  it('WHEN ids, a KVA state, a date and an unknown filter are set THEN no id and no field name shows', () => {
    expect(
      marks([
        { field: 'customer_id', value: 'uuid-1' },
        { field: 'vehicle_id', value: 'uuid-2' },
        { field: 'estimate_state', value: 'PENDING' },
        { field: 'scheduled_from', value: '2026-03-04T23:00:00.000Z' },
        { field: 'colour', value: 'rot' },
      ]),
    ).toEqual(['Ein Kunde', 'Ein Fahrzeug', expect.stringMatching(/^KVA: \S/), 'Geplant ab: 05.03.2026', 'Filter: rot'])
  })

  it('WHEN a quick filter shows the URL THEN there is no mark', () => {
    expect(marks([{ field: 'status', value: 'pickup' }])).toEqual([])
  })

  it('WHEN a mark is clicked THEN its field is removed', () => {
    const onRemove = vi.fn()
    render(<WorkshopOrderFilterMarks filters={[{ field: 'status', value: 'INVOICED' }]} onRemove={onRemove} />)
    fireEvent.click(screen.getByRole('button', { name: /Filter entfernen/ }))
    expect(onRemove).toHaveBeenCalledWith('status')
  })
})
