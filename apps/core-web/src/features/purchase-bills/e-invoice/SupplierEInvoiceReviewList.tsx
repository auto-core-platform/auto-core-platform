import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useSupplierEInvoicesToReview, type SupplierEInvoiceListItem } from '@/api/supplier-e-invoices'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { formatIsoDateOnly } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { useFindingText } from './EInvoiceFindings'
import { formatFileAmount } from './file-amount'
import { useReviewParam } from './review-param'

/** Filter chip of the bill list; the applied value lives in the URL (`filter_eInvoice=review`). */
export function EInvoiceReviewChip({ active, onChange }: { active: boolean; onChange: (active: boolean) => void }) {
  const { t } = useTranslation('finance')
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? 'secondary' : 'outline'}
      aria-pressed={active}
      data-action-exempt="ui-state"
      data-testid="e-invoice-review-chip"
      className="h-11 px-3 md:h-8"
      onClick={() => onChange(!active)}
    >
      {t('purchaseBills.eInvoice.review.title')}
    </Button>
  )
}

function ReviewRow({ item }: { item: SupplierEInvoiceListItem }) {
  const { t } = useTranslation('finance')
  const findingText = useFindingText()
  const { reviewLink } = useReviewParam()
  const findings = item.findingCodes.flatMap((code) => findingText(code) ?? [])
  return (
    <li>
      <Link
        to={reviewLink(item.id)}
        className="flex min-h-11 flex-col gap-1 px-4 py-3 hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
      >
        <span className="min-w-0 space-y-0.5">
          <span className="block break-words text-sm font-medium">
            {item.sellerName ?? t('purchaseBills.eInvoice.review.unknownSeller')} ·{' '}
            {item.invoiceNumber ?? t('purchaseBills.eInvoice.review.noNumber')}
          </span>
          <span className="block break-words text-sm text-muted-foreground">
            {findings.length > 0 ? findings.join(', ') : t(`purchaseBills.eInvoice.status.${item.status}`)}
          </span>
        </span>
        <span className="flex shrink-0 gap-3 text-sm sm:text-right">
          {item.issueDate && <span>{formatIsoDateOnly(item.issueDate)}</span>}
          {item.grandTotal !== null && (
            <span className="font-medium">{formatFileAmount(item.grandTotal, item.currency)}</span>
          )}
        </span>
      </Link>
    </li>
  )
}

/** Received e-invoices without a bill, newest first; a row opens the review dialog. */
export function SupplierEInvoiceReviewList() {
  const { t } = useTranslation('finance')
  const list = useSupplierEInvoicesToReview()
  const items = list.data?.pages.flatMap((page) => page.items) ?? []

  if (list.isPending) return <p className="text-sm text-muted-foreground">{t('purchaseBills.eInvoice.review.loading')}</p>
  if (list.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorMessage(list.error, t('purchaseBills.eInvoice.review.loadFailed'))}
      </p>
    )
  }
  if (items.length === 0) {
    return (
      <Empty>
        <EmptyDescription>{t('purchaseBills.eInvoice.review.empty')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-md border" aria-label={t('purchaseBills.eInvoice.review.title')}>
        {items.map((item) => (
          <ReviewRow key={item.id} item={item} />
        ))}
      </ul>
      {list.hasNextPage && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          data-action-exempt="ui-state"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('purchaseBills.eInvoice.review.loadMore')}
        </Button>
      )}
    </div>
  )
}
