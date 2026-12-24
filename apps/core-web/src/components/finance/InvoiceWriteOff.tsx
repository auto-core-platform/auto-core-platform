import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { BankPaymentHistoryItem } from '@/api/useInvoiceSettlement'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'
import { cn } from '@/lib/utils'

export type WriteOff = NonNullable<BankPaymentHistoryItem['writeOff']>

const REASON_KEYS = {
  SKONTO: 'settlement.writeOff.reasonSkonto',
  SMALL_AMOUNT: 'settlement.writeOff.reasonSmallAmount',
} as const

const PRINT_CSS = `
@page { size: A4; margin: 20mm; }
@media print {
  body * { visibility: hidden; }
  #write-off-receipt, #write-off-receipt * { visibility: visible; }
  #write-off-receipt { display: block !important; position: absolute; inset: 0 0 auto 0; width: 100%; background: Canvas; color: CanvasText; }
}
`

/** Who wrote off how much of the rest, why and when, with the VAT it takes back (AUT-2915). */
export function InvoiceWriteOffDetails({ writeOff }: { writeOff: WriteOff }) {
  const { t, i18n } = useTranslation('finance')
  return (
    <span
      className={cn('text-xs text-muted-foreground', writeOff.reversed && 'line-through')}
      data-testid="invoice-write-off"
    >
      {t('settlement.writeOff.summary', {
        reason: t(REASON_KEYS[writeOff.reason]),
        amount: formatCurrency(Number(writeOff.amount)),
        net: formatCurrency(Number(writeOff.net)),
        tax: formatCurrency(Number(writeOff.tax)),
        name: writeOff.createdByName ?? '–',
        date: formatIsoDateOnlyLocalized(writeOff.bookedOn, i18n.language),
      })}
    </span>
  )
}

type ReceiptProps = {
  writeOff: WriteOff
  invoiceNumber: string
  customerName: string
}

/** Correction receipt on paper, for business customers who have to lower their input VAT themselves. */
export function WriteOffReceiptPrintSheet({ writeOff, invoiceNumber, customerName }: ReceiptProps) {
  const { t, i18n } = useTranslation('finance')
  const rows = [
    ['issuer', [writeOff.issuerName, writeOff.issuerVatId].filter(Boolean).join(' · ')],
    ['invoice', invoiceNumber],
    ['customer', customerName],
    ['date', formatIsoDateOnlyLocalized(writeOff.bookedOn, i18n.language)],
    ['reason', t(REASON_KEYS[writeOff.reason])],
    // Margin scheme (§ 24 UStG AT, § 25a UStG DE): gross only, the VAT would disclose the dealer's margin.
    ...(writeOff.marginScheme
      ? []
      : ([
          ['net', formatCurrency(Number(writeOff.net))],
          ['tax', formatCurrency(Number(writeOff.tax))],
        ] as const)),
    ['gross', formatCurrency(Number(writeOff.amount))],
    ['person', writeOff.createdByName ?? '–'],
  ] as const
  return createPortal(
    <>
      <style>{PRINT_CSS}</style>
      <div id="write-off-receipt" className="hidden space-y-4" data-testid="write-off-receipt">
        <h1 className="text-xl font-semibold">{t('settlement.writeOff.receipt.title')}</h1>
        <table className="text-sm">
          <tbody>
            {rows.map(([key, value]) => (
              <tr key={key}>
                <th className="pr-6 text-left font-medium">{t(`settlement.writeOff.receipt.${key}`)}</th>
                <td className="tabular-nums">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-sm">
          {writeOff.marginScheme ? writeOff.marginSchemeLegalNote : t('settlement.writeOff.receipt.note')}
        </p>
      </div>
    </>,
    document.body,
  )
}
