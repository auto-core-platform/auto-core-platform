import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { InvoiceCustomerCell, InvoiceVehicleCell, invoiceVehicleLabel } from './invoice-list-cells'

const withVehicle = (vehicle: Record<string, string | null> | null) =>
  ({ id: 'inv-1', customer: { id: 'c', type: 'COMPANY', company_name: 'Firma' }, vehicle }) as unknown as Invoice

describe('invoice vehicle cell (AUT-1599)', () => {
  it.each([
    ['plate and model', { plate: 'L-AB 123', make: 'VW', model: 'Crafter' }, 'L-AB 123', 'VW Crafter'],
    ['only make and model', { plate: null, make: 'VW', model: 'Crafter' }, '', 'VW Crafter'],
    ['whitespace-only plate', { plate: '   ', make: 'VW', model: 'Crafter' }, '', 'VW Crafter'],
    ['no vehicle', null, '', ''],
  ])('WHEN the vehicle has %s THEN label is plate "%s" and model "%s"', (_name, vehicle, plate, model) => {
    expect(invoiceVehicleLabel(withVehicle(vehicle))).toEqual({ plate, model })
  })

  it('WHEN there is no plate and no model THEN the cell renders nothing, and the customer cell has no vehicle line', () => {
    const { container } = render(<InvoiceVehicleCell invoice={withVehicle({ plate: ' ', make: null, model: null })} />)
    expect(container).toBeEmptyDOMElement()
    render(<InvoiceCustomerCell invoice={withVehicle(null)} onDismiss={() => undefined} />)
    expect(screen.queryByTestId('invoice-customer-vehicle')).not.toBeInTheDocument()
  })

  it('WHEN the invoice has a vehicle THEN the customer cell shows plate and model as a line', () => {
    render(<InvoiceCustomerCell invoice={withVehicle({ plate: 'L-AB 123', make: 'VW', model: 'Crafter' })} onDismiss={() => undefined} />)
    expect(screen.getByTestId('invoice-customer-vehicle')).toHaveTextContent('L-AB 123 · VW Crafter')
  })
})
