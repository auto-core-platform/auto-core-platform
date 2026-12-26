import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../../locales/de/finance.json'
import { buildInvoiceItems, mapInvoiceLinesToBillLines } from '../bill-utils'
import type { BillLine } from '../types'
import { PurchaseBillCostTypeSelect } from './PurchaseBillCostTypeSelect'

registerGermanUiForTests()

const line = {
  tempId: 'l-1',
  source: 'manual',
  description: 'Miete',
  quantity: 1,
  unitCost: 900,
  taxRate: 20,
  taxCode: 'DOMESTIC',
} as BillLine
const select = () => screen.getByRole('combobox', { name: deFinance.purchaseBills.costType.label })

describe('PurchaseBillCostTypeSelect (AUT-3274)', () => {
  it('shows the supplier default while the line has no choice of its own', () => {
    render(<PurchaseBillCostTypeSelect line={line} supplierDefault="RENT" onChange={vi.fn()} />)

    expect(select()).toHaveValue('RENT')
    expect(buildInvoiceItems([line])[0]).not.toHaveProperty('costType')
  })

  it('saves what the form shows for a line without a choice', () => {
    expect(buildInvoiceItems([line], 'RENT')[0]).toHaveProperty('costType', 'RENT')
    expect(buildInvoiceItems([line], null)[0]).toHaveProperty('costType', null)
    expect(buildInvoiceItems([{ ...line, costType: 'ENERGY' }], 'RENT')[0]).toHaveProperty('costType', 'ENERGY')
  })

  it('lets the line override the default, also with "no cost type"', () => {
    const onChange = vi.fn()
    render(<PurchaseBillCostTypeSelect line={line} supplierDefault="RENT" onChange={onChange} />)

    fireEvent.change(select(), { target: { value: 'ENERGY' } })
    fireEvent.change(select(), { target: { value: '' } })

    expect(onChange.mock.calls).toEqual([[{ costType: 'ENERGY' }], [{ costType: null }]])
    expect(buildInvoiceItems([{ ...line, costType: null }])[0]).toHaveProperty('costType', null)
  })

  it('fixes a line of a purchase order to spare parts', () => {
    render(
      <PurchaseBillCostTypeSelect line={{ ...line, purchaseOrderItemId: 'poi-1' }} supplierDefault="RENT" onChange={vi.fn()} />,
    )

    expect(select()).toBeDisabled()
    expect(select()).toHaveValue('PARTS')
  })

  it('keeps the stored cost type of a saved line', () => {
    const stored = { id: 'l-1', description: 'Miete', quantity: '1', unit_price: '900', tax_rate: '20', tax_code: 'DOMESTIC' }
    const map = (cost_type: string | null) => mapInvoiceLinesToBillLines([{ ...stored, cost_type }] as never)[0]

    expect(map('RENT').costType).toBe('RENT')
    expect(map(null).costType).toBeNull()
  })
})
