import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { ImportJob } from '@/api/imports'
import deSettings from '../../../../../../locales/de/settings.json'
import { DataImportVehicleStockTotals } from './data-import-vehicle-stock-totals'

const texts = deSettings.dataImport.dryRun.vehicleStock

const job = (vehicle_stock?: ImportJob['totals']['vehicle_stock']) => ({ totals: { vehicle_stock } }) as ImportJob

describe('DataImportVehicleStockTotals (AUT-4384)', () => {
  it('shows number and value by kind and tax scheme and lists cars without price', () => {
    render(
      <DataImportVehicleStockTotals
        job={job({
          groups: [
            {
              site_code: 'MAIN',
              inventory_role: 'USED',
              tax_basis: 'VAT_SHOWN',
              count: 2,
              purchase_price: '24000.00',
              net_value: '20000.00',
              without_price: 1,
            },
          ],
          cars_without_price: [{ external_id: 'B-3', vin: 'WVW123', days_in_stock: 100 }],
        })}
      />,
    )

    const panel = screen.getByTestId('vehicle-stock-totals')
    expect(panel).toHaveTextContent(`MAIN · ${texts.roles.USED} · ${texts.bases.VAT_SHOWN}`)
    expect(panel).toHaveTextContent(/24\.000,00/)
    expect(panel).toHaveTextContent(/20\.000,00/)
    expect(panel).toHaveTextContent(texts.checkCars)
    expect(panel).toHaveTextContent(/B-3.*WVW123.*100/)
  })

  it('counts the payer roles the import ends (AUT-4697)', () => {
    const group = { site_code: 'MAIN', inventory_role: 'USED', tax_basis: 'VAT_SHOWN', count: 1, purchase_price: '1.00', net_value: '1.00', without_price: 0 }
    const { rerender } = render(<DataImportVehicleStockTotals job={job({ groups: [group], cars_without_price: [], ended_parties: 2 })} />)
    expect(screen.getByTestId('vehicle-stock-totals')).toHaveTextContent(texts.endedParties_other.replace('{{count}}', '2'))

    rerender(<DataImportVehicleStockTotals job={job({ groups: [group], cars_without_price: [] })} />)
    expect(screen.getByTestId('vehicle-stock-totals')).not.toHaveTextContent(/Rolle/)
  })

  it('renders nothing for another import type or an empty plan', () => {
    const { container, rerender } = render(<DataImportVehicleStockTotals job={job()} />)
    expect(container).toBeEmptyDOMElement()

    rerender(<DataImportVehicleStockTotals job={job({ groups: [], cars_without_price: [] })} />)
    expect(container).toBeEmptyDOMElement()
  })
})
