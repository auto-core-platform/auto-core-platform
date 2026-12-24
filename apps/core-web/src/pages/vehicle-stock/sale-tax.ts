import type { VehicleSale } from '@/api/vehicle-stock'

/** AUT-3579: how a sale is taxed, from the saved sale, else from the stock vehicle. */

export type SaleTaxScheme = 'standard' | 'margin'

type TaxedVehicle = { inventory_role?: string | null; tax_scheme?: string | null }

export function saleTaxScheme(sale: VehicleSale | undefined, vehicle: TaxedVehicle | undefined): SaleTaxScheme {
  if (sale?.tax_scheme_preview) return sale.tax_scheme_preview === 'STANDARD' ? 'standard' : 'margin'
  const newOrDemo = ['NEW', 'DEMO'].includes(vehicle?.inventory_role ?? '')
  return newOrDemo || vehicle?.tax_scheme === 'STANDARD' ? 'standard' : 'margin'
}

/** VAT rate in percent as the preview implies it, to one decimal; null without both amounts. */
export function previewVatRate(net: string | number | null | undefined, vat: string | number | null | undefined) {
  const base = Number(net)
  if (net == null || vat == null || !base) return null
  return Math.round((Number(vat) / base) * 1000) / 10
}

/** Why this sale cannot be invoiced for tax reasons, or null. */
export function saleTaxBlock(
  sale: VehicleSale | undefined,
  scheme: SaleTaxScheme,
  hasTradeIn: boolean,
): 'unconfirmed' | 'tradeIn' | null {
  if (sale && sale.status !== 'DRAFT') return null
  if (sale?.tax_unconfirmed_purchase_id) return 'unconfirmed'
  return scheme === 'standard' && hasTradeIn ? 'tradeIn' : null
}

/** The tax type of the sale on screen and why it cannot be invoiced; a typed trade-in counts before a stored one. */
export function saleTax(
  sale: VehicleSale | undefined,
  vehicle: TaxedVehicle | undefined,
  typedTradeIn: object | null,
  storedTradeIn: object | null | undefined,
) {
  const scheme = saleTaxScheme(sale, vehicle)
  return { taxScheme: scheme, taxBlock: saleTaxBlock(sale, scheme, Boolean(typedTradeIn ?? storedTradeIn)) }
}
