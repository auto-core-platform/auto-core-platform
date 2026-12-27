import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import enInventory from '../../../../../locales/en/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PartLabelDialog, type PartLabelRequest } from './PartLabelDialog'

registerGermanUiForTests()

const stock = vi.hoisted(() => ({ rows: [] as Array<{ location_id: string; location_code: string }> }))
vi.mock('@/api/inventory', () => ({ useInventoryStockByLocation: () => ({ data: stock.rows }) }))
vi.mock('@/api/locations', () => ({
  useLocations: () => ({
    data: [
      { id: 'bin-1', code: 'F1', name: 'Fach 1', type: 'bin' },
      { id: 'bin-2', code: 'F2', name: 'Fach 2', type: 'bin' },
    ],
  }),
}))

const item = {
  id: 'item-1',
  sku: 'BP-1026',
  name: 'Bremsbeläge vorne',
  // The label takes named fields only; a purchase price on the item must never reach it.
  cost_price: 47.11,
  default_locations: [] as Array<{ warehouse_root_id: string | null; location_id: string }>,
}

function open(request: PartLabelRequest = {}, defaults = item.default_locations, sku = item.sku) {
  const onClose = vi.fn()
  render(<PartLabelDialog item={{ ...item, sku, default_locations: defaults }} request={request} onClose={onClose} />)
  return { onClose }
}

const sheet = () => screen.getByTestId('stock-label-sheet')
const labels = () => sheet().querySelectorAll('.stock-label')

describe('PartLabelDialog (AUT-3144)', () => {
  beforeEach(() => {
    stock.rows = [{ location_id: 'bin-2', location_code: 'F2' }]
  })

  it('prints SKU, name, stocked bin and barcode, without any purchase price', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    open()
    expect(labels()).toHaveLength(1)
    expect(labels()[0]).toHaveTextContent('BP-1026')
    expect(labels()[0]).toHaveTextContent('Bremsbeläge vorne')
    expect(labels()[0]).toHaveTextContent('F2')
    expect(within(sheet()).getByTestId('stock-label-barcode')).toHaveAttribute('data-code', 'BP-1026')
    expect(document.body.textContent).not.toMatch(/47[,.]11/)
    fireEvent.click(screen.getByRole('button', { name: deInventory.labels.submit }))
    expect(print).toHaveBeenCalledOnce()
    print.mockRestore()
  })

  it('takes the booked bin and quantity of a receipt', () => {
    open({ binId: 'bin-1', copies: 3 })
    expect(screen.getByLabelText(`${deInventory.labels.count}`)).toHaveValue('3')
    expect(labels()).toHaveLength(3)
    expect(labels()[0]).toHaveTextContent('F1')
  })

  it('prefers the default bin over a stocked one', () => {
    open({}, [{ warehouse_root_id: null, location_id: 'bin-1' }])
    expect(labels()[0]).toHaveTextContent('F1')
  })

  it('prints without a bin line when the part has neither default bin nor stock', () => {
    stock.rows = []
    open()
    expect(labels()[0]).not.toHaveTextContent(/F[12]/)
    expect(screen.getByRole('button', { name: deInventory.labels.submit })).toBeEnabled()
  })

  it('says why printing is disabled for an invalid count', () => {
    open()
    fireEvent.change(screen.getByLabelText(deInventory.labels.count), { target: { value: '0' } })
    const submit = screen.getByRole('button', { name: deInventory.labels.submit })
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription('Anzahl zwischen 1 und 200 eingeben')
    expect(labels()).toHaveLength(0)
  })

  it('tells that a SKU with special characters gets no barcode', () => {
    open({}, [], 'ÖL-1')
    expect(screen.getByText(deInventory.labels.noBarcode)).toBeVisible()
    expect(screen.queryByTestId('stock-label-barcode')).toBeNull()
  })

  it('has the same label texts in German and English', () => {
    expect(Object.keys(enInventory.labels)).toEqual(Object.keys(deInventory.labels))
  })
})
