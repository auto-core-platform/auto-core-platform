import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { buildDataTableCsvFromDom } from '@/components/data-table/data-table-csv'
import { formatCurrency } from '@/lib/format'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InvoiceTotalCell } from './invoice-list-cells'

registerGermanUiForTests()

const column = { id: 'total_gross', accessorFn: () => '', columnDef: { meta: { label: 'Summe' } } }

const plain = (text: string) => text.replace(/\s+/g, ' ')

function exportTotalCsv(invoice: Partial<Invoice>): string {
  const { container } = render(
    <div>
      <div data-table-row="true">
        <div data-column-id="total_gross">
          <InvoiceTotalCell invoice={invoice as Invoice} />
        </div>
      </div>
    </div>,
  )
  const rows = Array.from(container.querySelectorAll('[data-table-row]'))
  return buildDataTableCsvFromDom([column] as never, rows)
}

describe('invoice list CSV: Summe column', () => {
  afterEach(cleanup)

  it('WHEN an invoice has a balance THEN the Summe cell holds only the amount, not the phone-only balance text', () => {
    const csv = exportTotalCsv({ status: 'ISSUED', total_gross: '19900', paid_amount: '0', outstanding_amount: '19900' })
    const [, value] = csv.trim().split(/\r?\n/)
    expect(plain(value.replace(/"/g, ''))).toBe(plain(formatCurrency(19900)))
    expect(csv).not.toMatch(/Bezahlt|Offen/)
  })

  it('WHEN an invoice has no balance THEN the Summe cell still holds the amount', () => {
    const csv = exportTotalCsv({ status: 'DRAFT', total_gross: '100' })
    expect(plain(csv)).toContain(plain(formatCurrency(100)))
  })

  it('WHEN the total is missing THEN the Summe cell is empty', () => {
    const csv = exportTotalCsv({ status: 'DRAFT', total_gross: '' })
    expect(csv.trim().split(/\r?\n/)[1] ?? '').toBe('')
  })
})
