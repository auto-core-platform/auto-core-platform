import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { PurchaseInvoice } from '@/api/types'
import { PurchaseBillLinesTable } from './PurchaseBillLinesTable'

registerGermanUiForTests()

const line = (id: string, description: string, extra: Record<string, unknown>) => ({
  id,
  description,
  quantity: '1',
  unit_price: '100.00',
  tax_rate: '0',
  line_total: '100.00',
  ...extra,
})

const lines = [
  line('l-1', 'EU-Teil', { tax_code: 'INTRA_COMMUNITY', export_tax_rate: '7' }),
  line('l-2', 'Bauleistung', { tax_code: 'REVERSE_CHARGE', export_tax_rate: null }),
  line('l-3', 'Inlandsteil', { tax_code: 'DOMESTIC', tax_rate: '19', line_total: '119.00' }),
] as unknown as PurchaseInvoice['lines']

describe('PurchaseBillLinesTable tax code and export rate (AUT-2885)', () => {
  it('shows the tax code and the stored rate of non-domestic lines only', () => {
    render(
      <MemoryRouter>
        <PurchaseBillLinesTable lines={lines} totalAmount="319.00" />
      </MemoryRouter>,
    )
    const row = (description: string) => screen.getByText(description).closest('tr')

    expect(row('EU-Teil')).toHaveTextContent('Ig. Erwerb · Export-Steuersatz 7 %')
    expect(row('Bauleistung')).toHaveTextContent('Reverse Charge')
    expect(row('Bauleistung')).not.toHaveTextContent('Export-Steuersatz')
    expect(row('Inlandsteil')).not.toHaveTextContent(/Export-Steuersatz|Ig\. Erwerb|Reverse Charge/)
  })

  it('AUT-4881: names the car of a line and asks to check the tax only where needed', () => {
    const car = { id: 'p-1', purchase_number: 'FA-1', make: 'VW', model: 'Golf' }
    const cars = [
      line('l-1', 'Auto A', { vehicle_purchase: car, tax_check_required: true }),
      line('l-2', 'Auto B', { vehicle_purchase: { ...car, id: 'p-2', purchase_number: 'FA-2' } }),
    ] as unknown as PurchaseInvoice['lines']
    render(
      <MemoryRouter>
        <PurchaseBillLinesTable lines={cars} totalAmount="200.00" />
      </MemoryRouter>,
    )

    expect(screen.getByText('Auto A').closest('tr')).toHaveTextContent('VW Golf · FA-1')
    expect(screen.getAllByText(deFinance.vehiclePayables.bill.taxCheck)).toHaveLength(1)
  })

  it('AUT-3274: names the cost type under the description of a line that has one', () => {
    render(
      <MemoryRouter>
        <PurchaseBillLinesTable lines={[line('l-rent', 'Halle', { cost_type: 'RENT' }), line('l-none', 'Rest', {})] as unknown as PurchaseInvoice['lines']} totalAmount="240.00" />
      </MemoryRouter>,
    )

    expect(screen.getByText('Miete')).toBeInTheDocument()
    expect(screen.queryByText('Ersatzteile')).not.toBeInTheDocument()
  })
})
