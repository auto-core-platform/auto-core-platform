import { useTranslation } from 'react-i18next'
import type { SupplierEInvoiceDetail, SupplierEInvoiceExistingBill } from '@/api/supplier-e-invoices'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'
import { roundMoney } from '@/lib/money'
import { formatFileAmount } from './file-amount'

/** File and bill side by side before attaching, which cannot be undone. */
export function EInvoiceAttachCompare({
  facts,
  bill,
}: {
  facts: SupplierEInvoiceDetail['facts']
  bill: SupplierEInvoiceExistingBill
}) {
  const { t } = useTranslation('finance')
  const difference = facts.grandTotal === null ? 0 : roundMoney(Number(facts.grandTotal) - Number(bill.totalAmount))
  const rows = [
    { label: t('columns.vendor'), file: facts.sellerName ?? '–', bill: bill.vendorName },
    {
      label: t('purchaseBills.eInvoice.review.date'),
      file: formatIsoDateOnly(facts.issueDate),
      bill: formatIsoDateOnly(bill.invoiceDate),
    },
    {
      label: t('purchaseBills.eInvoice.attach.total'),
      file: formatFileAmount(facts.grandTotal, facts.currency),
      bill: formatCurrency(bill.totalAmount),
    },
  ]
  return (
    <section className="space-y-2" aria-label={t('purchaseBills.eInvoice.attach.compare')}>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="w-1/4 px-2" />
            <TableHead className="px-2">{t('purchaseBills.eInvoice.attach.fileColumn')}</TableHead>
            <TableHead className="px-2">{t('purchaseBills.eInvoice.attach.billColumn')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.label}>
              <TableHead scope="row" className="h-auto p-2">
                {row.label}
              </TableHead>
              <TableCell className="break-words p-2">{row.file}</TableCell>
              <TableCell className="break-words p-2">{row.bill}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {difference !== 0 && (
        <p className="text-sm font-medium text-destructive">
          {t('purchaseBills.eInvoice.attach.difference', { amount: formatCurrency(difference) })}
        </p>
      )}
      <p className="text-sm">
        {t('purchaseBills.eInvoice.attach.amountsStay')} {t('purchaseBills.eInvoice.attach.final')}
      </p>
    </section>
  )
}
