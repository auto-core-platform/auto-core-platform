import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectiveInvoiceBlockedCustomer, CollectivePreviewPart } from '@/api/collective-invoice'
import { CustomerBlockOverrideControl, useCustomerBlockOverrideDraft } from '@/components/customers/CustomerBlockOverrideControl'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { FactList } from '@/components/page/FactList'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { formatDate } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { useOrderNumberIssue } from '@/pages/sales-orders/customer-order-number'
import type { CollectiveInvoiceIssue } from './use-collective-invoice-issue'

type BlockDraft = ReturnType<typeof useCustomerBlockOverrideDraft>

/** One override counts for every blocked customer of the invoice. */
function BlockControl({ customers, draft }: { customers: readonly CollectiveInvoiceBlockedCustomer[]; draft: BlockDraft }) {
  const { t } = useTranslation('sales')
  const [first] = customers
  if (!first) return null
  return (
    <div className="space-y-2">
      <p className="break-words text-sm">{t('invoices.collective.blocked', { names: customers.map(({ name }) => name).join(', ') })}</p>
      <CustomerBlockOverrideControl
        blockLevel={first.block_level}
        blockReason={first.block_reason}
        isOwner={draft.isOwner}
        overrideEnabled={draft.overrideEnabled}
        onOverrideEnabledChange={draft.setOverrideEnabled}
        overrideReason={draft.overrideReason}
        onOverrideReasonChange={draft.setOverrideReason}
        idPrefix="collective-invoice-block"
      />
    </div>
  )
}

/** The block still to be overridden; a request without a clear answer already carries its override. */
function useBlock(part: CollectivePreviewPart, isUnclear: boolean) {
  const { t } = useTranslation('sales')
  const draft = useCustomerBlockOverrideDraft()
  const customers = isUnclear ? [] : part.blocked_customers
  const blocked = customers.length > 0
  const text = draft.isOwner ? t('orders.block.overrideNeeded') : t('invoices.collective.reasons.blockedOwnerOnly')
  return { draft, customers, payload: draft.payloadFor(blocked), reason: draft.blocksSubmit(blocked) ? text : null }
}

function OpenedDialog({ part, issue }: { part: CollectivePreviewPart; issue: CollectiveInvoiceIssue }) {
  const { t } = useTranslation('sales')
  const reasonId = useId()
  const { isPending, isUnclear, close, submit } = issue
  const { draft, customers, payload, reason: blockReason } = useBlock(part, isUnclear)
  const orderNumber = useOrderNumberIssue(part.missing_order_number && !isUnclear)
  const reason = blockReason ?? orderNumber.blockedReason
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !isPending) close() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="collective-invoice-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('invoices.collective.issue')}</DialogTitle>
            <InfoHint label={t('invoices.collective.confirm.hintLabel')}>{t('invoices.collective.confirm.effect')}</InfoHint>
          </div>
        </DialogHeader>
        {isUnclear ? <p role="status" className="text-sm font-medium text-destructive">{t('invoices.collective.unclear')}</p> : null}
        <FactList
          items={[
            { id: 'deliveries', label: t('invoices.collective.deliveries'), value: part.delivery_count },
            { id: 'gross', label: t('invoices.detail.totals.total'), value: formatCurrency(part.total_gross) },
            { id: 'date', label: t('invoices.collective.confirm.date'), value: formatDate(new Date()) },
          ]}
        />
        <BlockControl customers={customers} draft={draft} />
        {orderNumber.notice}
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" disabled={isPending} onClick={close}>
            {t('shared.cancel')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              pending={isPending}
              label={isUnclear ? t('invoices.collective.resend') : t('invoices.collective.confirm.submit')}
              className="max-sm:min-h-11"
              disabled={reason !== null}
              describedBy={disabledReasonDescribedBy(reasonId, reason)}
              onClick={() => void submit({ ...payload, payerReferenceOverrideReason: orderNumber.override })}
            />
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Last look before the number is given: how many deliveries, how much, and with which date. */
export function CollectiveInvoiceConfirmDialog({ issue }: { issue: CollectiveInvoiceIssue }) {
  return issue.opened ? <OpenedDialog part={issue.opened.part} issue={issue} /> : null
}
