import { parseTransferAmount } from '@/components/finance/transfer-payment-form'

/** Cash from which the money laundering reminder shows (same rule as the server). */
const AML_CASH_CENTS = 1_000_000

export type PaymentMethodChoice = 'CASH' | 'CARD' | 'BOTH'

export type PayableInvoice = { id: string; outstanding: string; cashPaid: string }

export type PaymentFormValues = {
  method: PaymentMethodChoice
  /** Typed amount per chosen invoice; an invoice without an entry is not paid. */
  amounts: Record<string, string>
  /** Typed cash part when both kinds are used. */
  cashPart: string
  /** Typed cash handed over; empty when it matches the cash amount. */
  cashGiven: string
  amlConfirmed: boolean
}

export type PaymentBlocker = 'invoice' | 'amount' | 'amountTooHigh' | 'cashPart' | 'cashGiven' | 'aml'

export const cents = (value: string): number => Math.round(Number(value) * 100)
export const money = (value: number): string => (value / 100).toFixed(2)

function typedCents(input: string): number | null {
  const parsed = parseTransferAmount(input)
  return parsed === null ? null : cents(parsed)
}

type Line = { invoice: PayableInvoice; amount: number }

/** Cash pays the invoices in the order shown, the card pays the rest. */
function needsAml(lines: Line[], cash: number): boolean {
  if (cash >= AML_CASH_CENTS) return true
  let left = cash
  return lines.some(({ invoice, amount }) => {
    const part = Math.min(left, amount)
    left -= part
    return part > 0 && part + cents(invoice.cashPaid) >= AML_CASH_CENTS
  })
}

function lineBlocker(lines: Line[]): PaymentBlocker | null {
  if (lines.length === 0) return 'invoice'
  if (lines.some((line) => line.amount <= 0)) return 'amount'
  return lines.some((line) => line.amount > cents(line.invoice.outstanding)) ? 'amountTooHigh' : null
}

function cashBlocker(
  values: PaymentFormValues,
  { total, cash, given }: { total: number; cash: number; given: number | null },
): PaymentBlocker | null {
  if (values.method === 'BOTH' && (cash <= 0 || cash >= total)) return 'cashPart'
  const typed = values.cashGiven.trim() !== '' && cash > 0
  return typed && (given === null || given < cash) ? 'cashGiven' : null
}

/** Totals of the typed values and the first thing that keeps "Bezahlt" disabled. */
export function readPaymentForm(invoices: PayableInvoice[], values: PaymentFormValues) {
  const chosen = invoices.filter((invoice) => invoice.id in values.amounts)
  const lines = chosen.map((invoice) => ({ invoice, amount: typedCents(values.amounts[invoice.id]!) ?? 0 }))
  const total = lines.reduce((sum, line) => sum + line.amount, 0)
  const cashPart = values.method === 'BOTH' ? typedCents(values.cashPart) : null
  const cash = values.method === 'CASH' ? total : values.method === 'CARD' ? 0 : (cashPart ?? 0)
  const given = values.cashGiven.trim() && cash > 0 ? typedCents(values.cashGiven) : null
  const aml = needsAml(lines, cash)
  const blocker =
    lineBlocker(lines) ?? cashBlocker(values, { total, cash, given }) ?? (aml && !values.amlConfirmed ? 'aml' : null)
  return {
    total,
    cash,
    card: total - cash,
    change: given !== null && given >= cash ? given - cash : null,
    aml,
    blocker,
    request: {
      lines: lines.map((line) => ({ invoiceId: line.invoice.id, amount: money(line.amount) })),
      cashAmount: money(cash),
      cardAmount: money(total - cash),
      ...(given === null ? {} : { cashGiven: money(given) }),
      ...(aml ? { amlConfirmed: true } : {}),
    },
  }
}

export type LateEntryValues = {
  paperNumber: string
  paperTime: string
  outageStart: string
  outageEnd: string
  reason: string
}


/** The request part of a late entry, or null while a field is missing or the times do not fit. */
export function readLateEntry(values: LateEntryValues, now = Date.now()) {
  const times = [values.outageStart, values.paperTime, values.outageEnd].map((value) => Date.parse(value))
  const [start, paper, end] = times as [number, number, number]
  if (!values.paperNumber.trim() || !values.reason.trim()) return null
  if (times.some(Number.isNaN) || start > paper || paper > end || end > now) return null
  return {
    paperNumber: values.paperNumber.trim(),
    paperTime: new Date(paper).toISOString(),
    outageStart: new Date(start).toISOString(),
    outageEnd: new Date(end).toISOString(),
    reason: values.reason.trim(),
  }
}
