import { describe, expect, it } from 'vitest'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'
import { buildVehicleSaleConfirmSummary, confirmedVehicleSale, type VehicleSaleConfirmInput } from './vehicle-sale-confirm'

const t = ((key: string, opts?: Record<string, unknown>) => {
  const value = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], deVehicleStock)
  return String(value).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(opts?.[name]))
}) as Parameters<typeof buildVehicleSaleConfirmSummary>[0]

const complete: VehicleSaleConfirmInput = {
  vehicle: { year: 2019, make: 'VW', model: 'Golf', first_registration_date: '2019-03-01' },
  customer: { first_name: 'Susi', last_name: 'Sorglos', company_name: null },
  price: 24990,
  handoverDate: '2026-12-10',
  invoiceDay: '2026-12-24',
  buyerIsConsumer: true,
  garantieMonths: 12,
  tradeIn: { make: 'Skoda', model: 'Octavia', vin: 'WVWZZZ1KZAW000001', purchase_price: 5000 },
  taxScheme: 'margin',
}

describe('buildVehicleSaleConfirmSummary', () => {
  it('names standard VAT for a standard sale', () => {
    const text = buildVehicleSaleConfirmSummary(t, { ...complete, taxScheme: 'standard' })
    expect(text).toContain(`${deVehicleStock.sale.preview.taxMode}: ${deVehicleStock.tax.standard}`)
  })

  it('lists vehicle, buyer, price, tax mode, trade-in, warranty and handover', () => {
    const text = buildVehicleSaleConfirmSummary(t, complete)
    expect(text).toContain('2019 VW Golf')
    expect(text).toContain('Susi Sorglos')
    expect(text).toContain('24.990')
    expect(text).toContain(deVehicleStock.tax.margin)
    expect(text).toContain('Skoda Octavia')
    expect(text).toContain('12 Monate Garantie')
    expect(text).toContain(deVehicleStock.sale.confirm.irreversible)
    expect(text).not.toContain(deVehicleStock.sale.confirm.missingHandover)
    expect(text).not.toContain(deVehicleStock.sale.confirm.missingFirstRegistration)
    expect(text).not.toContain(deVehicleStock.sale.confirm.handoverOtherMonth)
  })

  it('lists what goes to the bank of the trade-in car (AUT-4601)', () => {
    const text = buildVehicleSaleConfirmSummary(t, { ...complete, tradeInBank: '3000.00' })
    expect(text).toContain(deVehicleStock.sale.confirm.tradeInBank)
    expect(text).toContain('3.000,00')
  })

  it('names the payer that ends with the sale (AUT-4697)', () => {
    const endingParties = [{ role: 'BILL_TO', customer: { type: 'COMPANY', company_name: 'Firma GmbH', first_name: '', last_name: '' } }]
    const text = buildVehicleSaleConfirmSummary(t, { ...complete, endingParties } as unknown as VehicleSaleConfirmInput)
    expect(text).toContain(deVehicleStock.sale.confirm.partyEnds.replace('{{party}}', 'Firma GmbH'))
    expect(buildVehicleSaleConfirmSummary(t, complete)).not.toContain('Firma GmbH')
  })

  it('warns about a missing handover date and first registration', () => {
    const text = buildVehicleSaleConfirmSummary(t, {
      ...complete,
      handoverDate: '',
      tradeIn: null,
      garantieMonths: null,
      vehicle: { ...complete.vehicle!, first_registration_date: null },
    })
    expect(text).toContain(deVehicleStock.sale.confirm.missingHandover)
    expect(text).toContain(deVehicleStock.sale.confirm.missingFirstRegistration)
    expect(text).toContain(deVehicleStock.sale.confirm.warrantyConsumer)
  })

  it.each([
    ['another month', '2026-11-30', '2026-12-01'],
    ['the same month of another year', '2025-12-24', '2026-12-24'],
  ])('points out a handover in %s than the invoice', (_case, handoverDate, invoiceDay) => {
    const text = buildVehicleSaleConfirmSummary(t, { ...complete, handoverDate, invoiceDay })
    expect(text).toContain(deVehicleStock.sale.confirm.handoverOtherMonth)
    expect(text).not.toContain(deVehicleStock.sale.confirm.missingHandover)
  })

  it('names the invoice day as date of supply without a handover date, and no month difference', () => {
    const text = buildVehicleSaleConfirmSummary(t, { ...complete, handoverDate: '' })
    expect(text).toContain('Leistungsdatum ist der Rechnungstag')
    expect(text).not.toContain(deVehicleStock.sale.confirm.handoverOtherMonth)
  })

  it('names type, number and title of each open notice without blocking', () => {
    const text = buildVehicleSaleConfirmSummary(t, {
      ...complete,
      openNotices: [
        { type: 'RECALL', external_ref: 'UIA-RC-77', title: 'Gurtstraffer Fahrerseite' },
        { type: 'CAMPAIGN', external_ref: 'UIA-KA-12', title: 'Software-Update Steuergerät' },
      ],
    })
    expect(text).toContain('Warnung: Rückruf UIA-RC-77 „Gurtstraffer Fahrerseite“ offen.')
    expect(text).toContain('Warnung: Kampagne UIA-KA-12 „Software-Update Steuergerät“ offen.')
    expect(text).toContain(deVehicleStock.sale.confirm.irreversible)
    expect(buildVehicleSaleConfirmSummary(t, complete)).not.toContain('offen.')
  })

  it('lists the deposit and the rest and says the invoice credits it (AUT-4444)', () => {
    const text = buildVehicleSaleConfirmSummary(t, { ...complete, deposit: { amount: 1000, rest: 18990 } })
    expect(text).toContain('Anzahlung')
    expect(text).toContain('1.000')
    expect(text).toContain('18.990')
    expect(text).toContain(deVehicleStock.sale.deposit.creditedOnInvoice)
    expect(buildVehicleSaleConfirmSummary(t, complete)).not.toContain('Anzahlung')
  })

  it('names the missing loan amount in place of the rest after the deposit (AUT-4791)', () => {
    const text = buildVehicleSaleConfirmSummary(t, { ...complete, deposit: { amount: 1000, rest: null, restUnknown: true } })
    expect(text).toContain(deVehicleStock.sale.deposit.restUnknown)
  })
})

describe('confirmedVehicleSale', () => {
  it('AUT-4398: takes price, buyer and the trade-in value and VIN the confirmation showed', () => {
    const facts = { sale_price: 7300, customer_id: 'buyer-1' }
    expect(confirmedVehicleSale(facts, complete.tradeIn)).toEqual({
      ...facts,
      trade_in: { vin: 'WVWZZZ1KZAW000001', allowance: 5000 },
    })
    expect(confirmedVehicleSale(facts, null)).toEqual({ ...facts, trade_in: null })
  })
})
