import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { WidgetBody } from './DashboardWidgetBodies'
import { dashboardWidgetSourcesByKey } from './sources'
import { formatFieldValue } from './utils'
import { normalizeWidgetRows } from './widget-row-normalizers'

registerGermanUiForTests()

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('de')
})

const SOURCE = dashboardWidgetSourcesByKey['gewaehrleistung-due']
const ENDS_ON = '2026-12-19T00:00:00.000Z'

/** API shape of a warranty-due row: nested vehicle and customer, date-only values as UTC midnight. */
const row = (plate: string | null) => ({
  vehicle_id: 'v1',
  vehicle: { make: 'Skoda', model: 'Octavia', plate },
  customer: { last_name: 'Steiner' },
  gewaehrleistung_ends_on: ENDS_ON,
})

function renderList(rows: unknown[]) {
  const normalized = normalizeWidgetRows(SOURCE.sourceKey, rows)
  render(
    <MemoryRouter>
      <WidgetBody
        widget={{ id: 'w', name: 'W', sourceKey: SOURCE.sourceKey, sourceLabel: 'W', href: '/x', displayType: 'list', createdAt: ENDS_ON }}
        source={SOURCE}
        data={{ rows: normalized, total: rows.length, fetchedCount: rows.length, hasClientFilters: false, unsupportedFilters: [] }}
      />
    </MemoryRouter>,
  )
  return screen.getAllByRole('listitem').map((item) => item.textContent)
}

describe('warranty-due list widget (AUT-2859)', () => {
  it('WHEN a row has a plate THEN it shows plate, make and model, and the day', () => {
    expect(renderList([row('DEMO-GW-TODAY')])).toEqual(['DEMO-GW-TODAY · Skoda Octavia · Steiner · 19.12.2026'])
  })

  it('WHEN a row has no plate THEN make and model identify the vehicle', () => {
    expect(renderList([row(null)])).toEqual(['Skoda Octavia · Steiner · 19.12.2026'])
  })

  it('WHEN the UI is English THEN the day uses the English format', async () => {
    await i18n.changeLanguage('en')
    expect(renderList([row(null)])).toEqual(['Skoda Octavia · Steiner · 19/12/2026'])
  })

  it('WHEN a row has no vehicle THEN the day still shows and nothing breaks', () => {
    expect(renderList([{ gewaehrleistung_ends_on: ENDS_ON }])).toEqual(['19.12.2026'])
  })
})

describe('no widget shows an ISO timestamp (AUT-2859)', () => {
  /** Field keys that carry a date or a time by naming convention. */
  const DATE_KEY = /(_at|_on|_date|_month)$/

  it('WHEN a source field is a date THEN it declares a date format', () => {
    const unformatted = Object.values(dashboardWidgetSourcesByKey).flatMap((source) =>
      source.fields.filter((field) => DATE_KEY.test(field.key) && !field.enumFormat).map((field) => `${source.sourceKey}.${field.key}`),
    )
    expect(unformatted).toEqual([])
  })

  it.each(Object.values(dashboardWidgetSourcesByKey))('WHEN $sourceKey formats its date fields THEN no timestamp is left', (source) => {
    for (const field of source.fields.filter((candidate) => DATE_KEY.test(candidate.key))) {
      expect(formatFieldValue(ENDS_ON, source, field.key)).not.toMatch(/T\d{2}:\d{2}/)
    }
  })
})
