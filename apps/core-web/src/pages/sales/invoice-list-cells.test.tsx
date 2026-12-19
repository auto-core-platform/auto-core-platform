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

  it('WHEN there is no plate and no model THEN the vehicle cell renders nothing', () => {
    const { container } = render(<InvoiceVehicleCell invoice={withVehicle({ plate: ' ', make: null, model: null })} />)
    expect(container).toBeEmptyDOMElement()
  })

  it.each([
    ['the invoice has a vehicle and the column is shown', { plate: 'L-AB 123', make: 'VW', model: 'Crafter' }, true, 'L-AB 123 · VW Crafter'],
    ['the Fahrzeug column is hidden', { plate: 'L-AB 123', make: 'VW', model: 'Crafter' }, false, null],
    ['the invoice has no vehicle', null, true, null],
  ])('WHEN %s THEN the customer cell vehicle line is %s', (_name, vehicle, showVehicle, line) => {
    render(<InvoiceCustomerCell invoice={withVehicle(vehicle)} onDismiss={() => undefined} onEdit={() => undefined} showVehicle={showVehicle} />)
    const element = screen.queryByTestId('invoice-customer-vehicle')
    if (line === null) expect(element).not.toBeInTheDocument()
    else expect(element).toHaveTextContent(line)
  })
})
