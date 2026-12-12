import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { buildDataTableCsvFromDom, getDataTableCsvFileName } from './data-table-csv'
import { DataTablePendingIcon } from './data-table-states'

registerGermanUiForTests()

type ExportColumns = Parameters<typeof buildDataTableCsvFromDom>[0]

const columns = [
  { id: 'amount', accessorFn: () => '', columnDef: { meta: { label: 'Summe' } } },
] as unknown as ExportColumns

function exportCell(cell: React.ReactNode): string[] {
  const { container } = render(
    <div>
      <div data-table-row="true">
        <div data-column-id="amount">{cell}</div>
      </div>
    </div>,
  )
  return buildDataTableCsvFromDom(columns, Array.from(container.querySelectorAll('[data-table-row]'))).trim().split(/\r?\n/)
}

describe('buildDataTableCsvFromDom companion text', () => {
  afterEach(cleanup)

  it.each(['sr-only', 'sm:hidden', 'md:hidden', 'lg:hidden', 'xl:hidden'])(
    'WHEN a cell has a %s companion THEN the CSV keeps the visible text and leaves the companion out',
    (hiddenClass) => {
      const lines = exportCell(
        <>
          <span>€ 100,00</span>
          <span className={hiddenClass}>Bezahlt: € 0,00</span>
        </>,
      )
      expect(lines).toEqual(['Summe', '€ 100,00'])
    },
  )

  it('WHEN a cell marks an action data-csv-skip THEN the CSV leaves its label out', () => {
    expect(exportCell(<><span>Entwurf</span><div data-csv-skip><button type="button">Löschen</button></div></>)).toEqual(['Summe', 'Entwurf'])
  })

  it('WHEN a pending row renders its sr-only label THEN the label is not exported', () => {
    expect(exportCell(<DataTablePendingIcon label="Wird gespeichert" />)).toEqual(['Summe'])
  })
})

describe('getDataTableCsvFileName', () => {
  const now = new Date(2026, 11, 5, 12)

  it.each([
    ['/customers', 'kunden_2026-12-05.csv'],
    ['/hr/employees', 'mitarbeiter_2026-12-05.csv'],
    ['/platform/tenants', 'mandanten_2026-12-05.csv'],
    ['/finance/accounting-export-readiness', 'exportbereitschaft_2026-12-05.csv'],
  ])('WHEN %s has no own name THEN the page title plus date is used, never export.csv', (pathname, expected) => {
    expect(getDataTableCsvFileName(undefined, undefined, { pathname, now })).toBe(expected)
  })

  it('WHEN an explicit name or saved-view title exists THEN it wins', () => {
    expect(getDataTableCsvFileName('a.csv', 'Rechnungen', { now })).toBe('a.csv')
    expect(getDataTableCsvFileName(undefined, 'Rechnungen', { now })).toBe('rechnungen.csv')
  })
})

describe('buildDataTableCsvFromDom date columns', () => {
  afterEach(cleanup)

  const dateColumns = [
    { id: 'date', accessorFn: () => '', columnDef: { meta: { label: 'Datum', csv: 'date' } } },
    { id: 'plain', accessorFn: () => '', columnDef: { meta: { label: 'Frei' } } },
  ] as unknown as ExportColumns

  function exportDates(dateCell: React.ReactNode): string[] {
    const { container } = render(
      <div data-table-row="true">
        <div data-column-id="date">{dateCell}</div>
        <div data-column-id="plain">
          <time dateTime="2026-12-05">05. Dez. 2026</time>
        </div>
      </div>,
    )
    return buildDataTableCsvFromDom(dateColumns, Array.from(container.querySelectorAll('[data-table-row]'))).trim().split(/\r?\n/)
  }

  it('WHEN a csv: date column shows "05. Dez. 2026" THEN the CSV holds 05.12.2026 and other columns keep the displayed text', () => {
    expect(exportDates(<time dateTime="2026-12-05T00:00:00.000Z">05. Dez. 2026</time>)).toEqual(['Datum;Frei', '05.12.2026;05. Dez. 2026'])
  })

  it('WHEN a csv: date cell has no time element (placeholder) THEN the CSV keeps the displayed text', () => {
    expect(exportDates(<span>–</span>)[1]).toBe('–;05. Dez. 2026')
  })
})
