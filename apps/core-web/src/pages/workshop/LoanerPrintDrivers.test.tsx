import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { LoanerPrintDrivers } from './loaner-print-sections'

type Driver = NonNullable<LoanerBooking['drivers']>[number]

const driver: Driver = {
  isCustomer: false,
  name: 'Anna Beispiel',
  addressStreet: 'Ringstraße 1',
  addressZip: '1010',
  addressCity: 'Wien',
  addressCountry: null,
  licenceClass: 'B',
  licenceValidUntil: '2031-05-04',
  licenceNoExpiry: false,
}

const renderDrivers = (booking: Partial<LoanerBooking>) =>
  render(<LoanerPrintDrivers booking={{ handedOverAt: new Date().toISOString(), ...booking } as LoanerBooking} customerName='Erika Lenkerin' />)

describe('LoanerPrintDrivers (AUT-3990)', () => {
  it('lists driver, further driver, licence data and the countries', () => {
    renderDrivers({
      drivers: [driver, { ...driver, isCustomer: true, name: null, addressStreet: null, addressZip: null, addressCity: null, licenceValidUntil: null, licenceNoExpiry: true }],
      abroadAllowed: true,
      abroadCountries: 'Kroatien',
    })
    expect(screen.getByText('Anna Beispiel')).toBeInTheDocument()
    expect(screen.getByText('Ringstraße 1, 1010 Wien')).toBeInTheDocument()
    expect(screen.getByText('Klasse B · gültig bis 04.05.2031')).toBeInTheDocument()
    expect(screen.getByText('Weiterer Fahrer: Erika Lenkerin')).toBeInTheDocument()
    expect(screen.getByText('Klasse B · ohne Ablaufdatum')).toBeInTheDocument()
    expect(screen.getByText('Kroatien')).toBeInTheDocument()
  })

  it('says that data was removed after the retention period', () => {
    renderDrivers({ drivers: [{ ...driver, name: null, licenceClass: null, licenceValidUntil: null }] })
    expect(screen.getByText('Name gelöscht')).toBeInTheDocument()
    expect(screen.getByText('Führerscheindaten gelöscht')).toBeInTheDocument()
  })

  it('shows nothing before the hand-over or without drivers and trip', () => {
    const { container } = renderDrivers({ drivers: [] })
    expect(container).toBeEmptyDOMElement()
  })
})
