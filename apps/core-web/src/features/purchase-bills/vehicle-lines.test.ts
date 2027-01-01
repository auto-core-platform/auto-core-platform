import { describe, expect, it } from 'vitest'
import type { LinkableVehiclePurchase } from '@/api/linkable-vehicle-purchases'
import { buildInvoiceItems } from './bill-utils'
import type { BillLine } from './types'
import { linkVehicleUpdates, newVehicleLine, proposalTarget, proposedVehicles, vehiclesForLine } from './vehicle-lines'

const golf: LinkableVehiclePurchase = {
  id: 'golf',
  purchase_number: 'FA-1',
  vehicle: 'VW Golf',
  seller_invoice_number: 'RE 100',
  purchase_price: '29750.00',
  tax_basis: 'VAT_SHOWN',
}
const polo: LinkableVehiclePurchase = {
  ...golf,
  id: 'polo',
  purchase_number: 'FA-2',
  vehicle: 'VW Polo',
  purchase_price: '9000.00',
  tax_basis: 'DEALER_MARGIN',
}

const line = (tempId: string, values: Partial<BillLine> = {}): BillLine => ({
  tempId,
  source: 'manual',
  description: tempId,
  quantity: 1,
  unitCost: 0,
  taxRate: 19,
  taxCode: 'DOMESTIC',
  ...values,
})

describe('cars on supplier bill lines (AUT-4881)', () => {
  it('WHEN an empty line gets a car THEN it takes the net price and the VAT of the purchase', () => {
    expect(linkVehicleUpdates(line('a'), golf, 19)).toMatchObject({ vehiclePurchaseId: 'golf', unitCost: 25000, taxRate: 19 })
    expect(linkVehicleUpdates(line('a'), polo, 19)).toMatchObject({ unitCost: 9000, taxRate: 0 })
  })

  it('WHEN the line has a price or comes from an e-invoice THEN the price of the bill stays', () => {
    expect(linkVehicleUpdates(line('a', { unitCost: 25100 }), golf, 19)).not.toHaveProperty('unitCost')
    const fromFile = linkVehicleUpdates(line('a', { eInvoiceLineNo: 1, assignmentOpen: true, taxRate: 0 }), golf, 19)
    expect(fromFile).toEqual({ vehiclePurchaseId: 'golf', vehicleLabel: 'VW Golf · FA-1', assignmentOpen: false })
  })

  it('WHEN a line changes its car THEN the price of the first car goes, a price of the bill stays', () => {
    const linked = line('a', { vehiclePurchaseId: 'polo', unitCost: 9000, taxRate: 0 })
    expect(linkVehicleUpdates(linked, golf, 19, polo)).toMatchObject({ unitCost: 25000, taxRate: 19 })
    expect(linkVehicleUpdates({ ...linked, unitCost: 9100 }, golf, 19, polo)).not.toHaveProperty('unitCost')
  })

  it('WHEN the car came tax-free from the EU THEN the line owes acquisition tax', () => {
    const fromEu: LinkableVehiclePurchase = { ...polo, tax_basis: 'EU_TAX_FREE' }
    const expected = { taxCode: 'INTRA_COMMUNITY', taxRate: 0, exportTaxRate: 19, unitCost: 9000 }
    expect(linkVehicleUpdates(line('a'), fromEu, 19)).toMatchObject(expected)
    expect(newVehicleLine(fromEu, 19)).toMatchObject(expected)
  })

  it('WHEN the user may not see the price THEN only the car and its VAT are set', () => {
    expect(newVehicleLine({ ...golf, purchase_price: undefined }, 19)).toEqual({
      vehiclePurchaseId: 'golf',
      vehicleLabel: 'VW Golf · FA-1',
      taxRate: 19,
      taxCode: 'DOMESTIC',
      exportTaxRate: null,
    })
  })

  it('WHEN the bill number is the one of a received car THEN the car is proposed until a line names it', () => {
    const cars = [golf, { ...polo, seller_invoice_number: 'RE-7' }]
    expect(proposedVehicles(' re100', [], cars).map((car) => car.id)).toEqual(['golf'])
    expect(proposedVehicles('re100', [line('a', { vehiclePurchaseId: 'golf' })], cars)).toEqual([])
    expect(proposedVehicles('  ', [], [{ ...golf, seller_invoice_number: '' }])).toEqual([])
  })

  it('WHEN a car is proposed THEN it goes to the line with its price, else only where there is no doubt', () => {
    const car = line('car', { unitCost: 25000 })
    const freight = line('freight', { unitCost: 300 })
    expect(proposalTarget([freight, car], golf, 19)).toBe(car)
    expect(proposalTarget([line('empty')], golf, 19)).toMatchObject({ tempId: 'empty' })
    expect(proposalTarget([freight], golf, 19)).toBeNull()
    expect(proposalTarget([freight, line('car', { unitCost: 24000 })], golf, 19)).toBeNull()
    expect(proposalTarget([line('goods', { purchaseOrderItemId: 'poi-1' })], golf, 19)).toBe('new')
  })

  it('WHEN another line names a car THEN this line cannot choose it', () => {
    const own = line('a', { vehiclePurchaseId: 'golf' })
    const other = line('b', { vehiclePurchaseId: 'polo' })
    expect(vehiclesForLine(own, [own, other], [golf, polo])).toEqual([golf])
  })

  it('WHEN a line with a car is saved THEN it has no cost type, whatever the supplier default is', () => {
    const [car, freight] = buildInvoiceItems(
      [line('a', { vehiclePurchaseId: 'golf', costType: 'PARTS' }), line('b', { costType: 'FREIGHT' })],
      'PARTS',
    )
    expect(car).toMatchObject({ vehiclePurchaseId: 'golf', costType: null })
    expect(freight).toHaveProperty('costType', 'FREIGHT')
    expect(freight).not.toHaveProperty('vehiclePurchaseId')
  })
})
