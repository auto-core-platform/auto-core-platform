import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { InfoHint } from '@/components/ui/info-hint'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCurrency, formatQuantity } from '@/lib/format'
import { roundMoney } from '@/lib/money'
import { formatLineDiscount, formatNumber, toNumber } from './invoice-detail-lines'
import type { groupLinesByTask, InvoiceLineSummary } from './invoice-detail-lines'

type TaskLineGroup = ReturnType<typeof groupLinesByTask>[number]
type RemainingLine = InvoiceCreditContextResponseDto['remainingLines'][number]

/** The backend returns a remaining line for every line; it only says something once part of the line was credited. */
function hasCreditedPart(summary: InvoiceLineSummary, remaining?: RemainingLine) {
  return Boolean(remaining) && toNumber(remaining!.remainingQuantity) !== toNumber(summary.item.quantity)
}

function PhoneLine({
  summary,
  remaining,
  showTax,
  standardTaxRate,
  showRestHint,
}: {
  summary: InvoiceLineSummary
  remaining?: RemainingLine
  showTax: boolean
  /** The legal entity's standard rate (server's first allowed rate): a line only names a rate that differs. */
  standardTaxRate: number | undefined
  showRestHint: boolean
}) {
  const { t } = useTranslation('sales')
  const { item } = summary
  const hasDiscount = summary.discountAmount > 0
  const taxRate = toNumber(item.tax_rate)
  const extras: string[] = []
  if (hasDiscount) extras.push(`${t('invoices.detail.columns.discount')} ${formatLineDiscount(summary)}`)
  if (showTax && taxRate !== standardTaxRate) {
    extras.push(`${t('invoices.detail.columns.tax')} ${formatNumber(taxRate)}%`)
  }
  const showRest = hasCreditedPart(summary, remaining)
  if (showRest) {
    extras.push(`${t('invoices.detail.columns.remaining')} ${formatQuantity(remaining!.remainingQuantity)}`)
  }

  return (
    <li className="flex items-start justify-between gap-3 py-3" data-testid="invoice-phone-line">
      <div className="min-w-0 flex-1">
        <div className="break-words font-medium">{item.description}</div>
        <div className="text-sm text-muted-foreground">
          {formatQuantity(toNumber(item.quantity))} × {formatCurrency(toNumber(item.unit_price))}
        </div>
        {extras.length > 0 ? (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            {extras.join(' · ')}
            {showRest && showRestHint ? (
              <InfoHint label={t('invoices.detail.columns.remainingHintLabel')}>
                {t('invoices.detail.columns.remainingHint')}
              </InfoHint>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="shrink-0 whitespace-nowrap text-right font-medium tabular-nums">
        {formatCurrency(summary.netAfterDiscount)}
      </div>
    </li>
  )
}

function PhoneGroup({ title, subtotal, children }: { title: string; subtotal?: string; children: ReactNode }) {
  const { t } = useTranslation('sales')
  return (
    <div className="mb-2">
      <div className="rounded-md bg-muted px-3 py-2 font-semibold">{title}</div>
      <ul className="divide-y">{children}</ul>
      {subtotal ? (
        <div className="flex justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm font-semibold">
          <span className="text-xs uppercase tracking-wide text-muted-foreground">{t('invoices.detail.taskSubtotal')}</span>
          <span className="whitespace-nowrap tabular-nums">{subtotal}</span>
        </div>
      ) : null}
    </div>
  )
}

/** Positionen below 640px: one row per line (description, quantity × unit price, sum) instead of a seven-column table. */
export function InvoicePhoneLines({
  invoice,
  lineSummaries,
  taskGroups,
  isWorkshopInvoice,
  isWorkshopOrderLoading,
  workshopOrderError,
  remainingByItemId,
  showTax,
}: {
  invoice: Invoice
  lineSummaries: InvoiceLineSummary[]
  taskGroups: TaskLineGroup[]
  isWorkshopInvoice: boolean
  isWorkshopOrderLoading: boolean
  workshopOrderError: unknown
  remainingByItemId: Map<string, RemainingLine>
  showTax: boolean
}) {
  const { t } = useTranslation('sales')
  // "Rest" is explained once: on the first line that shows it.
  const firstRestId = lineSummaries.find((summary) => hasCreditedPart(summary, remainingByItemId.get(summary.item.id)))?.item.id
  const renderLine = (summary: InvoiceLineSummary) => (
    <PhoneLine
      key={summary.item.id}
      summary={summary}
      remaining={remainingByItemId.get(summary.item.id)}
      showTax={showTax}
      standardTaxRate={invoice.allowed_tax_rates?.[0]}
      showRestHint={summary.item.id === firstRestId}
    />
  )

  if (invoice.items.length === 0) {
    return <p className="py-6 text-center text-muted-foreground">{t('invoices.detail.noLineItems')}</p>
  }
  if (isWorkshopInvoice && isWorkshopOrderLoading) {
    return <Skeleton className="h-24 w-full" />
  }
  if (!isWorkshopInvoice || workshopOrderError) {
    return (
      <>
        {workshopOrderError ? (
          <p className="py-3 text-center text-muted-foreground">{t('invoices.detail.taskGroupsFailed')}</p>
        ) : null}
        <ul className="divide-y">{lineSummaries.map(renderLine)}</ul>
      </>
    )
  }

  return (
    <>
      {taskGroups.map((group) => (
        <PhoneGroup
          key={group.key}
          title={t('invoices.detail.taskGroupTitle', { title: group.title })}
          subtotal={formatCurrency(roundMoney(group.lines.reduce((sum, line) => sum + line.netAfterDiscount, 0)))}
        >
          {group.lines.map(renderLine)}
        </PhoneGroup>
      ))}
    </>
  )
}
