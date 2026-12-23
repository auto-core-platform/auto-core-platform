import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { PurchaseInvoice } from '@/api/types'
import { DueCsvValues, SkontoCsvValues, TotalCsvValues } from './purchase-bill-csv'

afterEach(cleanup)

function values(node: React.ReactNode): Record<string, string> {
  const { container } = render(<>{node}</>)
  return Object.fromEntries(
    Array.from(container.querySelectorAll('[data-csv-part]'), (part) => [part.getAttribute('data-csv-part'), part.getAttribute('data-csv-value')]),
  )
}

const bill = (overrides: Partial<PurchaseInvoice>) =>
  ({ status: 'POSTED', due_date: '2026-12-09T00:00:00.000Z', total_amount: '1200', net_amount: '1000.00', tax_amount: '200.00', open_amount: '0.01', ...overrides }) as PurchaseInvoice

describe('purchase bill CSV values (AUT-2771)', () => {
  it('writes amounts with decimal comma, two decimals, without unit or thousands separator', () => {
    expect(values(<TotalCsvValues bill={bill({})} />)).toEqual({ net: '1000,00', tax: '200,00', total: '1200,00', open: '0,01', currency: 'EUR' })
  })

  it.each(['DRAFT', 'CANCELLED'] as const)('leaves the open amount of a %s bill empty', (status) => {
    expect(values(<TotalCsvValues bill={bill({ status })} />).open).toBe('')
  })

  it('leaves missing amounts empty', () => {
    expect(values(<TotalCsvValues bill={bill({ net_amount: undefined, tax_amount: undefined })} />)).toMatchObject({ net: '', tax: '' })
  })

  it('writes the due date alone and 0 days for a bill that cannot be overdue', () => {
    expect(values(<DueCsvValues bill={bill({ status: 'PAID' })} />)).toEqual({ due: '09.12.2026', daysOverdue: '0' })
  })

  it('writes Skonto deadline, rate and a summable amount as separate values (AUT-2766)', () => {
    const skonto = bill({ skonto_deadline: '2026-12-09T00:00:00.000Z', skonto_percent: '2.00', skonto_amount: '1060.00' })
    const written = values(<SkontoCsvValues bill={skonto} />)
    expect(written).toMatchObject({ deadline: '09.12.2026', amount: '1060,00' })
    expect(written.rate).toMatch(/^2\s?%$/)
  })

  it('leaves the Skonto values of a bill without Skonto empty (AUT-2766)', () => {
    expect(values(<SkontoCsvValues bill={bill({ skonto_deadline: null, skonto_percent: null })} />)).toEqual({ deadline: '', rate: '', amount: '' })
  })
})
