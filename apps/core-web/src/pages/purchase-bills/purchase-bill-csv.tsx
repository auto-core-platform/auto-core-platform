import type { PurchaseInvoice } from '@/api/types'
import { formatPercent } from '@/lib/format'
import { getPurchaseBillDueState } from './purchase-bill-due'

/** Purchase bills have no currency of their own; every amount is booked in euros. */
const BILL_CURRENCY = 'EUR'

/** `DD.MM.YYYY` of an ISO date or timestamp, which Excel (de) reads as a date; empty without a date. */
function csvDay(value: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '')
  return match ? `${match[3]}.${match[2]}.${match[1]}` : ''
}

/** Amount with decimal comma, two decimals, no thousands separator or unit, so Excel (de) can sum it. */
function csvAmount(value: string | null | undefined): string {
  const amount = Number.parseFloat(value ?? '')
  return Number.isFinite(amount) ? amount.toFixed(2).replace('.', ',') : ''
}

/** Value of one CSV column (`meta.csv.parts`) that is not what the cell shows on screen. */
function CsvValue({ part, value }: { part: string; value: string }) {
  return <span hidden data-csv-part={part} data-csv-value={value} />
}

export function DateCsvValue({ part, value }: { part: string; value: string | null | undefined }) {
  return <CsvValue part={part} value={csvDay(value)} />
}

/** Due date and, as a plain number, the days a posted open bill is past it. */
export function DueCsvValues({ bill }: { bill: PurchaseInvoice }) {
  const state = getPurchaseBillDueState(bill)
  return (
    <>
      <DateCsvValue part='due' value={bill.due_date} />
      <CsvValue part='daysOverdue' value={String(state?.kind === 'overdue' ? state.days : 0)} />
    </>
  )
}

/** Skonto deadline, rate and the server's amount at stake; empty where the bill has none. */
export function SkontoCsvValues({ bill }: { bill: PurchaseInvoice }) {
  const rate = bill.skonto_deadline && bill.skonto_percent ? formatPercent(Number(bill.skonto_percent), { maximumFractionDigits: 2 }) : ''
  return (
    <>
      <DateCsvValue part='deadline' value={bill.skonto_deadline} />
      <CsvValue part='rate' value={rate} />
      <CsvValue part='amount' value={csvAmount(bill.skonto_amount)} />
    </>
  )
}

/** Open amount and currency; drafts and cancelled bills owe nothing, so their open amount stays empty. */
export function OpenCsvValues({ bill }: { bill: PurchaseInvoice }) {
  const owed = bill.status !== 'DRAFT' && bill.status !== 'CANCELLED'
  return (
    <>
      <CsvValue part='open' value={owed ? csvAmount(bill.open_amount) : ''} />
      <CsvValue part='currency' value={BILL_CURRENCY} />
    </>
  )
}

/** Net, VAT and gross of a list row, followed by open amount and currency. */
export function TotalCsvValues({ bill }: { bill: PurchaseInvoice }) {
  return (
    <>
      <CsvValue part='net' value={csvAmount(bill.net_amount)} />
      <CsvValue part='tax' value={csvAmount(bill.tax_amount)} />
      <CsvValue part='total' value={csvAmount(bill.total_amount)} />
      <OpenCsvValues bill={bill} />
    </>
  )
}
