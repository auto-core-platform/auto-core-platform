import type { TFunction } from 'i18next'
import type { Customer } from '@/api/types'
import type { VehicleSaleFinancing } from '@/api/vehicle-sale-financing'
import type { ConfirmedVehicleSale, VehicleLoanerBooking, VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import type { TradeInSummary } from '@/components/vehicle-stock/VehicleSaleTradeInSection'
import type { VehicleNotice } from '@/api/vehicle-notices'
import { formatVehicleNoticeType } from '@/pages/vehicles/vehicle-notice-model'
import { formatCurrency, formatDateTime, formatIsoDateOnly } from '@/lib/format'
import { loanerCustomerName } from './sale-loan'
import type { VehiclePartyResponse } from '@/api/vehicles'
import { formatHandOverParty } from '@/pages/vehicles/hand-over-parties'
import type { SaleDeposit } from './sale-deposit'
import type { SaleTaxScheme } from './sale-tax'
import type { VehicleSaleDraftFacts } from './vehicle-sale-draft'
import { confirmedLines, saleRevenueTotal } from './vehicle-sale-lines'

export type VehicleSaleConfirmInput = {
  vehicle: Pick<VehicleStockDetail, 'year' | 'make' | 'model' | 'first_registration_date'> | undefined
  customer: Pick<Customer, 'first_name' | 'last_name' | 'company_name'> | null
  price: number
  handoverDate: string
  /** Today's site day (`YYYY-MM-DD`), the day the invoice gets. */
  invoiceDay: string
  buyerIsConsumer: boolean
  garantieMonths: number | null
  tradeIn: TradeInSummary | null
  /** AUT-4601: the loan of the trade-in car; it goes to the bank, not off the price. */
  tradeInBank?: string | null
  /** Deposit paid on the reservation: listed with the rest; the invoice credits it. */
  deposit?: SaleDeposit | null
  /** An open recall or campaign: the confirmation warns, it does not block. */
  openNotices?: readonly Pick<VehicleNotice, 'type' | 'title' | 'external_ref'>[]
  taxScheme: SaleTaxScheme
  /** Open loaner reservations of the car: the confirmation warns, it does not block. */
  loanerReservations?: readonly VehicleLoanerBooking[]
  /** AUT-4600: a loan or leasing that is not agreed or not paid yet; the confirmation warns, it does not block. */
  financing?: Pick<VehicleSaleFinancing, 'state' | 'kind'> | null
  /** AUT-4697: payer, leasing company and driver of the car that end with this sale. */
  endingParties?: readonly VehiclePartyResponse[]
}

/** The question before the car goes out: the approval or the money of the bank is still missing. */
function financingWarnings(t: TFunction<'vehicleStock'>, financing: VehicleSaleConfirmInput['financing']): string[] {
  if (!financing || financing.state === 'PAID_OUT') return []
  const approved = financing.state === 'APPROVED' || financing.state === 'PAPERS_SENT'
  return [t(approved ? 'sale.confirm.financingNotPaid' : 'sale.confirm.financingNotApproved')]
}

/** The handover date is printed as date of supply, so say when it is missing or in another month. */
function supplyDateWarnings(t: TFunction<'vehicleStock'>, handoverDate: string, invoiceDay: string): string[] {
  if (!handoverDate) return [t('sale.confirm.missingHandover')]
  return handoverDate.slice(0, 7) === invoiceDay.slice(0, 7) ? [] : [t('sale.confirm.handoverOtherMonth')]
}

function loanerReservationLines(t: TFunction<'vehicleStock'>, reservations: readonly VehicleLoanerBooking[] = []): string[] {
  return reservations.map((booking) =>
    t('sale.confirm.loanerReservation', {
      name: loanerCustomerName(booking),
      from: formatDateTime(booking.planned_from),
    }),
  )
}

function depositLines(t: TFunction<'vehicleStock'>, deposit: SaleDeposit | null | undefined): string[] {
  if (!deposit) return []
  const amount = t('reservation.depositLine', { amount: formatCurrency(deposit.amount) })
  if (deposit.restUnknown) return [amount, t('sale.deposit.restUnknown')]
  return deposit.rest === null ? [amount] : [amount, t('sale.deposit.rest', { amount: formatCurrency(deposit.rest) })]
}

function depositNotes(t: TFunction<'vehicleStock'>, deposit: SaleDeposit | null | undefined): string[] {
  return deposit ? [t('sale.deposit.creditedOnInvoice')] : []
}

function tradeInBankLines(t: TFunction<'vehicleStock'>, bank: string | null | undefined): string[] {
  return bank ? [`${t('sale.confirm.tradeInBank')}: ${formatCurrency(Number(bank))}`] : []
}

/** The price, positions, buyer and trade-in of that summary, sent with the invoice request so the server can compare. */
export function confirmedVehicleSale(
  facts: Pick<VehicleSaleDraftFacts, 'sale_price' | 'customer_id'>,
  tradeIn: TradeInSummary | null,
  sale?: Pick<VehicleSale, 'lines'>,
): ConfirmedVehicleSale {
  const lines = confirmedLines(sale)
  return {
    sale_price: saleRevenueTotal(sale, facts.sale_price),
    ...(lines ? { lines } : {}),
    customer_id: facts.customer_id,
    trade_in: tradeIn ? { vin: tradeIn.vin, allowance: tradeIn.purchase_price } : null,
  }
}

/** Plain-text summary shown in the finalize confirmation: one `label: value` line per fact, then warnings. */
export function buildVehicleSaleConfirmSummary(
  t: TFunction<'vehicleStock'>,
  input: VehicleSaleConfirmInput,
): string {
  const { vehicle, customer, tradeIn } = input
  const none = '—'
  const buyer = customer
    ? customer.company_name || `${customer.first_name} ${customer.last_name}`.trim()
    : none
  const lines = [
    `${t('sale.confirm.vehicle')}: ${vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model}` : none}`,
    `${t('sale.buyer')}: ${buyer}`,
    `${t('sale.salePriceGross')}: ${Number.isNaN(input.price) ? none : formatCurrency(input.price)}`,
    ...depositLines(t, input.deposit),
    `${t('sale.preview.taxMode')}: ${t(`tax.${input.taxScheme}`)}`,
    `${t('sale.confirm.tradeIn')}: ${
      tradeIn
        ? `${tradeIn.make} ${tradeIn.model}, ${formatCurrency(tradeIn.purchase_price)}`
        : none
    }`,
    ...tradeInBankLines(t, input.tradeInBank),
    `${t('sale.confirm.warranty')}: ${
      input.garantieMonths
        ? t('sale.confirm.warrantyWithGuarantee', { months: input.garantieMonths })
        : t(input.buyerIsConsumer ? 'sale.confirm.warrantyConsumer' : 'sale.confirm.warrantyStatutory')
    }`,
    `${t('sale.handoverDate')}: ${input.handoverDate ? formatIsoDateOnly(input.handoverDate) : none}`,
  ]
  lines.push(...depositNotes(t, input.deposit))
  lines.push(...supplyDateWarnings(t, input.handoverDate, input.invoiceDay))
  if (vehicle && !vehicle.first_registration_date) lines.push(t('sale.confirm.missingFirstRegistration'))
  for (const notice of input.openNotices ?? []) {
    const label = [formatVehicleNoticeType(notice.type), notice.external_ref].filter(Boolean).join(' ')
    lines.push(t('sale.confirm.openNotice', { label, title: notice.title }))
  }
  lines.push(...financingWarnings(t, input.financing))
  for (const party of input.endingParties ?? []) lines.push(t('sale.confirm.partyEnds', { party: formatHandOverParty(party) }))
  lines.push(...loanerReservationLines(t, input.loanerReservations))
  lines.push(t('sale.confirm.irreversible'))
  return lines.join('\n')
}
