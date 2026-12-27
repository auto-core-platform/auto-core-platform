import { Fragment, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { useWorkshopOrder } from '@/api/workshop'
import { useInvoiceSite } from './use-invoice-site'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency, formatQuantity } from '@/lib/format'
import { hasInvoiceBalance } from './invoice-balance-display'
import {
  calculateTotalSavings,
  formatLineDiscount,
  formatNumber,
  groupLinesByTask,
  summarizeInvoiceLine,
  toNumber,
} from './invoice-detail-lines'
import type { InvoiceLineSummary } from './invoice-detail-lines'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { InvoicePhoneLines } from './InvoicePhoneLines'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { roundMoney } from '@/lib/money'

type RemainingLine = InvoiceCreditContextResponseDto['remainingLines'][number]

/** Line math and, for workshop invoices, the grouping of lines under the order's tasks. */
function useInvoiceLines(invoice: Invoice) {
  const { t } = useTranslation('sales')
  const { isOtherSite } = useInvoiceSite(invoice)
  // The workshop order is bound to the invoice's site: at another site the read would 404 (AUT-2848).
  const workshopOrderId = isOtherSite ? '' : (invoice.workshop_order_id ?? '')
  const {
    data: workshopOrder,
    isLoading: isWorkshopOrderLoading,
    error: workshopOrderError,
  } = useWorkshopOrder(workshopOrderId)
  const isWorkshopInvoice = Boolean(invoice.workshop_order_id)

  const lineSummaries = useMemo(() => invoice.items.map(summarizeInvoiceLine), [invoice])

  const taskGroups = useMemo(() => {
    if (!isWorkshopInvoice || isOtherSite || isWorkshopOrderLoading || workshopOrderError) return []
    return groupLinesByTask(workshopOrder?.tasks, lineSummaries, {
      additionalItems: t('invoices.detail.additionalItems'),
      workshopTasks: t('invoices.detail.workshopTasks'),
    })
  }, [isWorkshopInvoice, isOtherSite, isWorkshopOrderLoading, lineSummaries, workshopOrder, workshopOrderError])

  return {
    lineSummaries,
    taskGroups,
    totalSavings: calculateTotalSavings(invoice, lineSummaries),
    isWorkshopInvoice,
    isWorkshopOrderLoading,
    workshopOrderError,
  }
}

/** Below Tailwind `sm` the lines render as a list instead of the seven-column table. */
const PHONE_LINES_BREAKPOINT = 640

type InvoiceLines = ReturnType<typeof useInvoiceLines>

/** Margin-scheme (§ 24 UStG) invoices show no VAT rate on lines. */
const showLineTaxRate = (invoice: Invoice) => invoice.tax_mode !== 'MARGIN_SCHEME'

function InvoiceLineRow({
  summary,
  remaining,
  showTax,
}: {
  summary: InvoiceLineSummary
  remaining?: RemainingLine
  showTax: boolean
}) {
  return (
    <TableRow>
      <TableCell>{summary.item.description}</TableCell>
      <TableCell className="text-right">{formatQuantity(toNumber(summary.item.quantity))}</TableCell>
      <TableCell className="text-right">
        {remaining ? formatQuantity(remaining.remainingQuantity) : '—'}
      </TableCell>
      <TableCell className="text-right">{formatCurrency(toNumber(summary.item.unit_price))}</TableCell>
      <TableCell className="text-right">{formatLineDiscount(summary)}</TableCell>
      {showTax ? (
        <TableCell className="text-right">{formatNumber(toNumber(summary.item.tax_rate))}%</TableCell>
      ) : null}
      <TableCell className="text-right font-medium">{formatCurrency(summary.netAfterDiscount)}</TableCell>
    </TableRow>
  )
}

function InvoiceLineItemRows({
  invoice,
  lines,
  remainingByItemId,
}: {
  invoice: Invoice
  lines: InvoiceLines
  remainingByItemId: Map<string, RemainingLine>
}) {
  const { t } = useTranslation('sales')
  const showTax = showLineTaxRate(invoice)
  const colCount = showTax ? 7 : 6
  const renderLine = (summary: InvoiceLineSummary) => (
    <InvoiceLineRow
      key={summary.item.id}
      showTax={showTax}
      summary={summary}
      remaining={remainingByItemId.get(summary.item.id)}
    />
  )

  if (invoice.items.length === 0) {
    return (
      <TableRow>
        <TableCell colSpan={colCount} className="py-6 text-center text-muted-foreground">
          {t('invoices.detail.noLineItems')}
        </TableCell>
      </TableRow>
    )
  }

  if (!lines.isWorkshopInvoice) {
    return <>{lines.lineSummaries.map(renderLine)}</>
  }

  if (lines.isWorkshopOrderLoading) {
    return (
      <TableSkeleton cols={colCount} rows={3} />
    )
  }

  if (lines.workshopOrderError) {
    return (
      <>
        <TableRow>
          <TableCell colSpan={colCount} className="py-3 text-center text-muted-foreground">
            {t('invoices.detail.taskGroupsFailed')}
          </TableCell>
        </TableRow>
        {lines.lineSummaries.map(renderLine)}
      </>
    )
  }

  return (
    <>
      {lines.taskGroups.map((group) => {
        const taskSubtotal = roundMoney(group.lines.reduce((sum, line) => sum + line.netAfterDiscount, 0))
        return (
          <Fragment key={group.key}>
            <TableRow className="bg-muted hover:bg-muted">
              <TableCell colSpan={colCount} className="font-semibold text-foreground">
                {t('invoices.detail.taskGroupTitle', { title: group.title })}
              </TableCell>
            </TableRow>
            {group.lines.map(renderLine)}
            <TableRow className="bg-muted/50 hover:bg-muted/50">
              <TableCell colSpan={colCount - 1} className="text-right text-xs uppercase tracking-wide text-muted-foreground font-semibold">
                {t('invoices.detail.taskSubtotal')}
              </TableCell>
              <TableCell className="text-right font-semibold">
                {formatCurrency(taskSubtotal)}
              </TableCell>
            </TableRow>
          </Fragment>
        )
      })}
    </>
  )
}

function InvoiceBalanceTotals({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  if (!hasInvoiceBalance(invoice)) return null

  return (
    <div className="space-y-1 border-t pt-2">
      <div className="flex justify-between">
        <span className="text-muted-foreground">{t('invoices.detail.totals.paid')}</span>
        <span className="tabular-nums">{formatCurrency(Number(invoice.paid_amount))}</span>
      </div>
      <div className="flex justify-between font-semibold">
        <span>{t('invoices.detail.totals.outstanding')}</span>
        <span className="tabular-nums">{formatCurrency(Number(invoice.outstanding_amount))}</span>
      </div>
    </div>
  )
}

/** AUT-3334: subtotal and invoice discount above the VAT table, as on the PDF. */
function InvoiceDiscountRows({ discount }: { discount: Invoice['invoice_discount'] }) {
  const { t } = useTranslation('sales')
  if (!discount) return null
  return (
    <div className="space-y-2 border-b pb-2">
      <div className="flex justify-between gap-4">
        <span className="text-muted-foreground">{t('invoices.detail.totals.subtotal')}</span>
        <span className="tabular-nums shrink-0">{formatCurrency(toNumber(discount.subtotal))}</span>
      </div>
      <div className="flex justify-between gap-4">
        <span className="text-muted-foreground">{t('invoices.detail.totals.invoiceDiscount')}</span>
        <span className="tabular-nums shrink-0">{formatCurrency(-toNumber(discount.amount))}</span>
      </div>
    </div>
  )
}

function InvoiceTaxBreakdownSection({
  taxBreakdown,
  discount,
}: {
  taxBreakdown: NonNullable<Invoice['tax_breakdown']>
  discount: Invoice['invoice_discount']
}) {
  const { t } = useTranslation('sales')
  // With more than one rate, each VAT row names its share of the invoice discount.
  const shares = discount && discount.rates.length > 1 ? discount.rates : []
  const label = (bucket: NonNullable<Invoice['tax_breakdown']>[number]) => {
    const values = {
      rate: formatNumber(toNumber(bucket.rate)),
      net: formatCurrency(toNumber(bucket.net)),
    }
    const share = shares.find((entry) => toNumber(entry.rate) === toNumber(bucket.rate))
    return share
      ? t('invoices.detail.totals.taxRateRowDiscounted', {
          ...values,
          discount: formatCurrency(-toNumber(share.amount)),
        })
      : t('invoices.detail.totals.taxRateRow', values)
  }
  if (taxBreakdown.length === 0) return null

  return (
    <div className="space-y-1.5 pb-2 border-b">
      <div className="text-xs font-medium text-muted-foreground">
        {t('invoices.detail.totals.taxBreakdownTitle')}
      </div>
      {taxBreakdown.map((bucket) => (
        <div key={bucket.rate} className="flex justify-between gap-4">
          <span className="text-muted-foreground">{label(bucket)}</span>
          <span className="tabular-nums shrink-0">{formatCurrency(toNumber(bucket.tax))}</span>
        </div>
      ))}
    </div>
  )
}

/** AUT-4555: NoVA carries no VAT and stands on its own, as on the PDF. */
function InvoiceNovaRow({ total }: { total: Invoice['nova_total'] }) {
  const { t } = useTranslation('sales')
  if (!total) return null
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{t('invoices.detail.totals.nova')}</span>
      <span className="tabular-nums shrink-0">{formatCurrency(Number(total))}</span>
    </div>
  )
}

/** AUT-4550: money paid for the customer carries no VAT and stands on its own, as on the PDF. */
function InvoicePassThroughRow({ total }: { total: Invoice['pass_through_total'] }) {
  const { t } = useTranslation('sales')
  if (!total) return null
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{t('invoices.detail.totals.passThrough')}</span>
      <span className="tabular-nums shrink-0">{formatCurrency(Number(total))}</span>
    </div>
  )
}

function InvoiceTotals({ invoice, totalSavings }: { invoice: Invoice; totalSavings: number }) {
  const { t } = useTranslation('sales')

  if (invoice.tax_mode === 'MARGIN_SCHEME') {
    return (
      <>
        <div className="flex justify-between border-t pt-2 font-semibold">
          <span>{t('invoices.detail.totals.total')}</span>
          <span>{formatCurrency(Number(invoice.total_gross))}</span>
        </div>
        <InvoiceBalanceTotals invoice={invoice} />
        {invoice.margin_scheme_legal_note ? (
          <p className="text-xs text-muted-foreground">
            {invoice.margin_scheme_legal_note}
          </p>
        ) : null}
      </>
    )
  }

  return (
    <>
      <InvoiceDiscountRows discount={invoice.invoice_discount} />
      <InvoiceTaxBreakdownSection taxBreakdown={invoice.tax_breakdown ?? []} discount={invoice.invoice_discount} />
      <div className="flex justify-between">
        <span className="text-muted-foreground">{t('invoices.detail.totals.net')}</span>
        <span>{formatCurrency(Number(invoice.total_net) - Number(invoice.pass_through_total ?? 0) - Number(invoice.nova_total ?? 0))}</span>
      </div>
      <div className="flex justify-between">
        <span className="text-muted-foreground">{t('invoices.detail.totals.tax')}</span>
        <span>{formatCurrency(Number(invoice.total_tax))}</span>
      </div>
      <InvoiceNovaRow total={invoice.nova_total} />
      <InvoicePassThroughRow total={invoice.pass_through_total} />
      {totalSavings > 0 && (
        <div className="flex justify-between">
          <span className="font-semibold text-success">{t('invoices.detail.totals.totalSavings')}</span>
          <span className="font-semibold text-success">-{formatCurrency(totalSavings)}</span>
        </div>
      )}
      <div className="flex justify-between border-t pt-2 font-semibold">
        <span>{t('invoices.detail.totals.total')}</span>
        <span>{formatCurrency(Number(invoice.total_gross))}</span>
      </div>
      <InvoiceBalanceTotals invoice={invoice} />
    </>
  )
}

export function InvoiceLineItemsCard({
  invoice,
  remainingLines,
}: {
  invoice: Invoice
  remainingLines?: RemainingLine[]
}) {
  const { t } = useTranslation('sales')
  const lines = useInvoiceLines(invoice)
  const remainingByItemId = new Map(
    (remainingLines ?? []).map((line) => [line.originalItemId, line]),
  )
  const isPhone = useIsBelowWidth(PHONE_LINES_BREAKPOINT)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('invoices.detail.lineItems')}</CardTitle>
      </CardHeader>
      <CardContent>
        {isPhone ? (
          <InvoicePhoneLines
            invoice={invoice}
            lineSummaries={lines.lineSummaries}
            taskGroups={lines.taskGroups}
            isWorkshopInvoice={lines.isWorkshopInvoice}
            isWorkshopOrderLoading={lines.isWorkshopOrderLoading}
            workshopOrderError={lines.workshopOrderError}
            remainingByItemId={remainingByItemId}
            showTax={showLineTaxRate(invoice)}
          />
        ) : (
          <Table scrollCue>
            <TableHeader>
              <TableRow>
                <TableHead>{t('invoices.detail.columns.description')}</TableHead>
                <TableHead className="text-right">{t('invoices.detail.columns.qty')}</TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center justify-end gap-1">
                    {t('invoices.detail.columns.remaining')}
                    <InfoHint label={t('invoices.detail.columns.remainingHintLabel')}>
                      {t('invoices.detail.columns.remainingHint')}
                    </InfoHint>
                  </span>
                </TableHead>
                <TableHead className="text-right">{t('invoices.detail.columns.unitPrice')}</TableHead>
                <TableHead className="text-right">{t('invoices.detail.columns.discount')}</TableHead>
                {showLineTaxRate(invoice) ? (
                  <TableHead className="text-right">{t('invoices.detail.columns.tax')}</TableHead>
                ) : null}
                <TableHead className="text-right">{t('invoices.detail.columns.total')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <InvoiceLineItemRows invoice={invoice} lines={lines} remainingByItemId={remainingByItemId} />
            </TableBody>
          </Table>
        )}

        <div className="mt-6 ml-auto w-full max-w-xs space-y-2 text-sm">
          <InvoiceTotals invoice={invoice} totalSavings={lines.totalSavings} />
        </div>
      </CardContent>
    </Card>
  )
}
