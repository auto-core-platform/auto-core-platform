import * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { Invoice } from '@/api/types'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { PageCard } from '@/components/page/PageCard'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import { Button } from '@/components/ui/button'
import { createCreditNoteChangeRecipientAction, type CreditNoteRecipientContext } from '@/features/actions/credit-note-recipient-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnlyLocalized } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'
import { CreditNoteRecipientDialog } from './CreditNoteRecipientDialog'

type ReleasedDelivery = NonNullable<CreditNoteResponseDto['releasedDeliveries']>[number]

const NO_DELIVERIES: ReleasedDelivery[] = []
const LINK_CLASS = 'text-primary hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center'

function OrderNumber({ delivery }: { delivery: ReleasedDelivery }) {
  const canRead = can(useAccess(), 'sales.order.read')
  if (!canRead) return <span>{delivery.orderNumber}</span>
  return (
    <Link to={APP_ROUTE_PATHS.salesOrderDetail.replace(':id', delivery.salesOrderId)} className={LINK_CLASS}>
      {delivery.orderNumber}
    </Link>
  )
}

/** The invoice that bills the delivery again, or what is still open and who gets the next invoice. */
function DeliveryState({ delivery }: { delivery: ReleasedDelivery }) {
  const { t } = useTranslation('finance')
  const { invoice } = delivery
  if (invoice) {
    return (
      <p className="flex flex-wrap items-center gap-x-1">
        <span className="text-muted-foreground">{t('creditNotes.detail.releasedDeliveries.billedWith')}</span>
        <Link to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', invoice.id)} className={LINK_CLASS}>
          {invoice.invoiceNumber}
        </Link>
      </p>
    )
  }
  return (
    <>
      <p className="tabular-nums">{t('creditNotes.detail.releasedDeliveries.openNet', { amount: formatCurrency(delivery.openNet) })}</p>
      <p>{t('creditNotes.detail.releasedDeliveries.recipient', { name: delivery.recipient.name })}</p>
    </>
  )
}

function DeliveryItem({ delivery }: { delivery: ReleasedDelivery }) {
  const { i18n } = useTranslation('finance')
  return (
    <li className="space-y-1 break-words">
      <p className="flex flex-wrap items-center gap-x-2">
        <span className="font-medium">{delivery.deliveryNumber}</span>
        <span className="text-muted-foreground">{formatIsoDateOnlyLocalized(delivery.deliveryDate, i18n.language)}</span>
        <OrderNumber delivery={delivery} />
      </p>
      <DeliveryState delivery={delivery} />
    </li>
  )
}

/** The collective invoice that takes these deliveries; one page per recipient, site and month. */
function collectivePaths(billable: readonly ReleasedDelivery[], site: string): string[] {
  const paths = billable.map(({ recipient, deliveryDate }) => {
    const params = new URLSearchParams({ customer: recipient.id, site, month: deliveryDate.slice(0, 7) })
    return `${APP_ROUTE_PATHS.salesInvoiceCollective}?${params.toString()}`
  })
  return [...new Set(paths)]
}

function CollectiveLinks({ billable, siteId }: { billable: readonly ReleasedDelivery[]; siteId: string | null | undefined }) {
  const { t } = useTranslation('finance')
  const canIssue = can(useAccess(), 'invoice.collective.issue')
  if (!canIssue || !siteId || billable.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {collectivePaths(billable, siteId).map((path) => (
        <Button key={path} variant="outline" size="sm" className="max-sm:min-h-11 pointer-coarse:min-h-11" asChild>
          <Link to={path}>{t('creditNotes.detail.releasedDeliveries.toCollective')}</Link>
        </Button>
      ))}
    </div>
  )
}

/** The recipient all open deliveries share. */
function sharedRecipient(billable: readonly ReleasedDelivery[]) {
  const ids = new Set(billable.map(({ recipient }) => recipient.id))
  return ids.size === 1 ? billable[0].recipient : undefined
}

/** The step stays away while nothing is open: the recipient of a billed delivery cannot be changed. */
function useRecipientStep(creditNote: CreditNoteResponseDto, billable: boolean, openRecipient: () => void, name: string) {
  const { t } = useTranslation('finance')
  const context = React.useMemo<CreditNoteRecipientContext>(() => ({ openRecipient }), [openRecipient])
  const steps = React.useMemo<PageStep<{ id: string }, CreditNoteRecipientContext>[]>(
    () => (billable ? [{ place: 'more', action: createCreditNoteChangeRecipientAction(t, true) }] : []),
    [t, billable],
  )
  return useRecordActions('credit_note', { record: creditNote, context, steps, name })
}

/**
 * AUT-4541: the deliveries a billing error opened again, until each of them is on a new invoice. A wrong invoice
 * recipient is corrected here, before the new invoice is issued.
 */
export function useCreditNoteReleasedDeliveries(
  creditNote: CreditNoteResponseDto,
  invoice: Invoice | undefined,
  name: string,
): { actions: PageAction[]; card: React.ReactNode; dialog: React.ReactNode } {
  const { t } = useTranslation('finance')
  const [isOpen, setIsOpen] = React.useState(false)
  const openRecipient = React.useCallback(() => setIsOpen(true), [])
  const deliveries = creditNote.status === 'FINALIZED' ? (creditNote.releasedDeliveries ?? NO_DELIVERIES) : NO_DELIVERIES
  const billable = deliveries.filter((delivery) => delivery.billable)
  const actions = useRecipientStep(creditNote, billable.length > 0, openRecipient, name)
  const card = deliveries.length === 0 ? null : (
    <PageCard key="released" title={t('creditNotes.detail.releasedDeliveries.title')} testId="credit-note-released-deliveries">
      <ul className="space-y-3">
        {deliveries.map((delivery) => <DeliveryItem key={delivery.id} delivery={delivery} />)}
      </ul>
      <CollectiveLinks billable={billable} siteId={invoice?.site_id} />
    </PageCard>
  )
  const dialog = isOpen ? <CreditNoteRecipientDialog creditNoteId={creditNote.id} current={sharedRecipient(billable)} onClose={() => setIsOpen(false)} /> : null
  return { actions, card, dialog }
}
