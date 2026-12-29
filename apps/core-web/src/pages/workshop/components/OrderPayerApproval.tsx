import { useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateWorkshopOrder } from '@/api/workshop'
import { fetchPayerApprovalPdf } from '@/api/workshop/payer-approval'
import type { WorkshopOrder } from '@/api/types'
import { menuEntry } from '@/components/document/DocumentMoreMenu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createPayerApprovalActions, type PayerApprovalContext } from '@/features/actions/payer-approval-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { hasPayerApprovalContext, missingPayerReferences } from '@/features/workshop/payer-references'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { OrderApproverField } from './OrderApproverField'
import { PayerApprovalDialog } from './PayerApprovalDialog'

function OrderNumberForm({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const update = useUpdateWorkshopOrder()
  const stored = order.payer_order_number ?? ''
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? stored

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await update.mutateAsync({ id: order.id, payerOrderNumber: value.trim() || null })
      setDraft(null)
      toast.success(t('payerApproval.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('payerApproval.saveFailed')))
    }
  }

  return (
    <form className='space-y-1' onSubmit={(event) => void submit(event)}>
      <Label htmlFor='order-payer-number' className='text-muted-foreground'>
        {t('payerApproval.orderNumber')}
      </Label>
      <div className='flex gap-2'>
        <Input id='order-payer-number' className='min-h-11' maxLength={100} value={value} onChange={(event) => setDraft(event.target.value)} />
        <Button type='submit' variant='outline' className='min-h-11' disabled={update.isPending || value.trim() === stored}>
          {t('payerApproval.save')}
        </Button>
      </div>
    </form>
  )
}

/** The recorded approval and, with a limit, what the order is above it. */
function ApprovalSummary({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  if (!order.payer_approval_date) return null
  const check = order.approvalLimitCheck?.source === 'PAYER' ? order.approvalLimitCheck : null
  const facts = [order.payer_approval_number, formatDate(order.payer_approval_date), order.payer_approval_name].filter(Boolean)
  return (
    <div data-testid='payer-approval-summary'>
      <div className='text-muted-foreground'>{t('payerApproval.approval')}</div>
      <div className='font-medium break-words'>{facts.join(' · ')}</div>
      {check && (
        <div className={check.exceeded ? 'font-medium text-warning' : 'text-muted-foreground'} data-testid='payer-approval-limit'>
          {check.exceeded
            ? t('payerApproval.exceeded', { limit: formatCurrency(check.limit_cents / 100), missing: formatCurrency(Number(check.missing_gross)) })
            : t('payerApproval.within', { limit: formatCurrency(check.limit_cents / 100) })}
        </div>
      )}
    </div>
  )
}

function MissingReferences({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const missing = missingPayerReferences(order)
  if (!missing.orderNumber && !missing.approval) return null
  return (
    <ul role='alert' className='text-sm text-destructive' data-testid='payer-missing'>
      {missing.orderNumber && <li>{t('payerApproval.missingOrderNumber')}</li>}
      {missing.approval && <li>{t('payerApproval.missingApproval')}</li>}
    </ul>
  )
}

function StoredOrderNumber({ value }: { value?: string | null }) {
  const { t } = useTranslation('workshop')
  if (!value) return null
  return (
    <div>
      <div className='text-muted-foreground'>{t('payerApproval.orderNumber')}</div>
      <div className='font-medium'>{value}</div>
    </div>
  )
}

async function downloadApproval(order: WorkshopOrder, failure: string) {
  try {
    triggerBlobDownload(await fetchPayerApprovalPdf(order.id), order.payer_approval_document_name ?? 'approval.pdf')
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, failure))
  }
}

function usePayerActions(order: WorkshopOrder, context: PayerApprovalContext, editable: boolean, expanded: boolean) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const actions = useMemo(() => createPayerApprovalActions(t), [t])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const [editApprover, recordApproval, openDocument] = actions
  const hasDocument = Boolean(order.payer_approval_document_name)
  const definitions = useMemo(
    () => [
      ...(editable && !expanded ? [editApprover] : []),
      ...(editable ? [recordApproval] : []),
      ...(hasDocument ? [openDocument] : []),
    ],
    [editable, expanded, hasDocument, editApprover, recordApproval, openDocument],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, order.order_number ?? order.id)
  return { editApprover, recordApproval, openDocument, record, access }
}

/** Approver, order number and approval of the payer; `entries` asks for them from the payer menu while none is there. */
export function useOrderPayerApproval(order: WorkshopOrder) {
  const { t } = useTranslation('workshop')
  const [asked, setAsked] = useState(false)
  const [recording, setRecording] = useState(false)
  const editable = order.status !== 'INVOICED' && order.status !== 'CANCELLED' && !!order.customer_id
  const expanded = asked || hasPayerApprovalContext(order)
  const context = useMemo<PayerApprovalContext>(
    () => ({
      editApprover: () => setAsked(true),
      recordApproval: () => {
        setAsked(true)
        setRecording(true)
      },
      openDocument: () => void downloadApproval(order, t('payerApproval.openFailed')),
    }),
    [order, t],
  )
  const actions = usePayerActions(order, context, editable, expanded)
  const entries = editable && !expanded ? menuEntry(actions.editApprover, actions.record, context, actions.access) : []
  return { order, editable, expanded, context, actions, entries, recording, setRecording }
}

/** AUT-4588: who approves, the payer's order number and approval. An invoiced or cancelled order is read-only. */
export function OrderPayerApproval({ approval }: { approval: ReturnType<typeof useOrderPayerApproval> }) {
  const { t } = useTranslation('workshop')
  const { order, editable, expanded, context, actions, recording, setRecording } = approval
  if (!expanded) return null
  const buttonProps = { record: actions.record, runContext: context, access: actions.access, size: 'sm', showIcon: false, className: 'min-h-11 sm:min-h-8' } as const

  return (
    <div className='space-y-3' data-testid='order-payer-approval'>
      {editable ? (
        <>
          <OrderApproverField order={order} />
          <OrderNumberForm order={order} />
        </>
      ) : (
        <StoredOrderNumber value={order.payer_order_number} />
      )}
      <ApprovalSummary order={order} />
      <MissingReferences order={order} />
      <div className='flex flex-wrap gap-2'>
        {editable && <RegistryActionButton action={actions.recordApproval} {...buttonProps} label={t('payerApproval.record')} />}
        {order.payer_approval_document_name && (
          <RegistryActionButton action={actions.openDocument} {...buttonProps} label={t('payerApproval.openDocument')} />
        )}
      </div>
      {editable && <PayerApprovalDialog order={order} open={recording} onOpenChange={setRecording} />}
    </div>
  )
}
