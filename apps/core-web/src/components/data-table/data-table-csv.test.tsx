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

  it('WHEN a list has no own name THEN the page title plus date is used, never export.csv', () => {
    const names = ['/customers', '/hr/employees', '/platform/tenants', '/finance/accounting-export-readiness', '/unknown-page'].map((pathname) =>
      getDataTableCsvFileName(undefined, undefined, { pathname, now }),
    )
    for (const name of names) {
      expect(name).not.toBe('export.csv')
      expect(name).toMatch(/^[a-z0-9-]+_2026-12-05\.csv$/)
    }
  })

  it('WHEN an explicit name or saved-view title exists THEN it wins', () => {
    expect(getDataTableCsvFileName('a.csv', 'Rechnungen', { now })).toBe('a.csv')
    expect(getDataTableCsvFileName(undefined, 'Rechnungen', { now })).toBe('rechnungen.csv')
  })
})
