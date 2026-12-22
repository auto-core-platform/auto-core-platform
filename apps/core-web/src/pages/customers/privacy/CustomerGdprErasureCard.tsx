import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Check, Copy, ShieldAlert } from 'lucide-react'
import type { TFunction } from 'i18next'

import { useAccess } from '@/access/use-access'
import {
  useCompleteErasureResponseTask,
  useCustomerErasureStatus,
  useEraseCustomer,
  useRequestCustomerErasure,
  type CustomerErasureBlockerItem,
  type CustomerErasureStatus,
} from '@/api/customers'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DateField } from '@/components/ui/date-field'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { canEraseCustomer } from '@/features/actions/action-role-predicates'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'
import { formatCurrency } from '@/lib/utils'

const ERASE_REASON_ID = 'customer-gdpr-erase-disabled-reason'
const RECEIVED_ON_ID = 'customer-gdpr-received-on'

function blockerCategoryLabel(t: TFunction<'customers'>, category: CustomerErasureBlockerItem['category']): string {
  return t(`erasure.categories.${category}`)
}

function formatBlockerListText(t: TFunction<'customers'>, items: CustomerErasureBlockerItem[]): string {
  return items
    .map((item) => {
      const cat = blockerCategoryLabel(t, item.category)
      return item.amount !== null ? `${cat} ${item.reference} (${formatCurrency(item.amount)})` : `${cat} ${item.reference}`
    })
    .join(', ')
}

function BlockerList({ items }: { items: CustomerErasureBlockerItem[] }) {
  const { t } = useTranslation('customers')
  if (items.length === 0) return null
  return (
    <ul className='max-h-48 space-y-1.5 overflow-y-auto rounded-md border p-3 text-sm' data-testid='gdpr-erasure-blockers-list'>
      {items.map((item) => (
        <li key={`${item.category}-${item.id}`} className='flex flex-wrap items-center justify-between gap-2'>
          <span>
            <span className='font-medium'>{blockerCategoryLabel(t, item.category)}</span>
            {' · '}
            <span className='font-mono text-xs'>{item.reference}</span>
          </span>
          {item.amount !== null ? (
            <span className='tabular-nums font-medium'>{formatCurrency(item.amount)}</span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function ReplyDraftSection({
  status,
  onComplete,
  completing,
}: {
  status: CustomerErasureStatus
  onComplete: () => void
  completing: boolean
}) {
  const { t } = useTranslation('customers')
  const [copied, setCopied] = useState(false)
  const requestDate = status.erasureRequestedAt ? formatDate(status.erasureRequestedAt) : ''
  const dueDate = status.erasureResponseDueAt ? formatDate(status.erasureResponseDueAt) : ''
  const listText = formatBlockerListText(t, status.blockers.items)
  const draft = listText
    ? t('erasure.replyDraft', { date: requestDate, list: listText })
    : t('erasure.replyDraftNoOpenItems', { date: requestDate })

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draft)
      setCopied(true)
      toast.success(t('erasure.replyCopied'))
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error(t('erasure.replyCopyFailed'))
    }
  }

  return (
    <div className='space-y-2 rounded-md border bg-muted/30 p-3 text-sm' data-testid='gdpr-erasure-reply-task'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='font-medium'>{t('erasure.replyTaskTitle')}</span>
        {status.erasureResponseCompletedAt ? (
          <Badge variant='secondary'>{t('erasure.replyCompleted')}</Badge>
        ) : dueDate ? (
          <Badge variant='outline'>{t('erasure.replyDue', { date: dueDate })}</Badge>
        ) : null}
      </div>
      <p className='whitespace-pre-line text-xs text-muted-foreground' data-testid='gdpr-erasure-reply-draft'>
        {draft}
      </p>
      <div className='flex flex-wrap gap-2'>
        <Button type='button' size='sm' variant='outline' className='min-h-11 sm:min-h-9' data-action-exempt='ui-state' onClick={() => void handleCopy()}>
          {copied ? <Check className='mr-1.5 h-3.5 w-3.5' /> : <Copy className='mr-1.5 h-3.5 w-3.5' />}
          {t('erasure.copyReply')}
        </Button>
        {!status.erasureResponseCompletedAt ? (
          <Button
            type='button'
            size='sm'
            variant='secondary'
            className='min-h-11 sm:min-h-9'
            disabled={completing}
            data-action-id={ENTITY_ACTION_IDS.customerGdprCompleteResponse}
            onClick={onComplete}
          >
            {t('erasure.markReplied')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function ErasureStateBadge({ status }: { status: CustomerErasureStatus }) {
  const { t } = useTranslation('customers')
  switch (status.state) {
    case 'ERASED':
      return <Badge variant='secondary' data-testid='gdpr-erasure-state-badge'>{t('erasure.states.erased')}</Badge>
    case 'READY_FOR_ERASURE':
      return <Badge variant='default' data-testid='gdpr-erasure-state-badge'>{t('erasure.states.readyForErasure')}</Badge>
    case 'PENDING_BLOCKED':
      return <Badge variant='outline' data-testid='gdpr-erasure-state-badge'>{t('erasure.states.pendingBlocked')}</Badge>
    case 'PENDING_REPLY':
      return <Badge variant='outline' data-testid='gdpr-erasure-state-badge'>{t('erasure.states.pendingReply')}</Badge>
    case 'BLOCKED':
      return <Badge variant='destructive' data-testid='gdpr-erasure-state-badge'>{t('erasure.states.blocked')}</Badge>
    case 'ELIGIBLE':
      return <Badge variant='outline' data-testid='gdpr-erasure-state-badge'>{t('erasure.states.eligible')}</Badge>
  }
}

function BlockedSummary({ blockers }: { blockers: CustomerErasureStatus['blockers'] }) {
  const { t } = useTranslation('customers')
  // Items from the previous system are only settled by a newer import.
  const hasImportedCandidates = blockers.items.some(
    (item) => item.category === 'OPEN_LEGACY_ITEM' || item.category === 'OPEN_CREDIT',
  )
  return (
    <div className='space-y-2' data-testid='gdpr-erasure-blocked-summary'>
      <p className='text-sm font-medium text-destructive'>
        {t('erasure.blockedSummary', { count: blockers.totalCount, amount: formatCurrency(blockers.totalAmount) })}
      </p>
      <BlockerList items={blockers.items} />
      {hasImportedCandidates ? <p className='text-xs text-muted-foreground'>{t('erasure.legacyHint')}</p> : null}
    </div>
  )
}

function ErasureNotices({ status }: { status: CustomerErasureStatus }) {
  const { t } = useTranslation('customers')
  if (status.erased) return null
  return (
    <>
      {status.blockers.blocked ? (
        <BlockedSummary blockers={status.blockers} />
      ) : status.state !== 'PENDING_REPLY' ? (
        <p className='text-sm text-muted-foreground'>{t('erasure.readyToEraseHint')}</p>
      ) : null}
      {!status.erasureRequestedAt ? (
        <p className='text-sm font-medium' data-testid='gdpr-reply-first-hint'>{t('erasure.replyFirstHint')}</p>
      ) : null}
    </>
  )
}

function ErasureDialogBody({
  status,
  onCompleteReply,
  completing,
}: {
  status: CustomerErasureStatus
  onCompleteReply: () => void
  completing: boolean
}) {
  const { t } = useTranslation('customers')
  const requested = Boolean(status.erasureRequestedAt)
  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <ErasureStateBadge status={status} />
        {requested ? (
          <Badge variant='secondary' data-testid='gdpr-marketing-locked-badge'>
            {t('erasure.marketingLocked')}
          </Badge>
        ) : null}
      </div>

      {status.state === 'READY_FOR_ERASURE' ? (
        <div className='rounded-md border border-primary/40 bg-primary/5 p-3 text-sm font-medium' data-testid='gdpr-ready-banner'>
          {t('erasure.readyBanner')}
        </div>
      ) : null}

      <ErasureNotices status={status} />

      {requested && !status.erased ? (
        <ReplyDraftSection status={status} onComplete={onCompleteReply} completing={completing} />
      ) : null}
    </div>
  )
}

/** The server refuses older receipt days: the GDPR applies from this one. */
const EARLIEST_RECEIVED_ON = '2018-05-25'

/** Confirmation of "Löschung vormerken": the marketing lock it sets cannot be lifted in the app. */
function RequestConfirmPanel({
  busy,
  onCancel,
  onConfirm,
}: {
  busy: boolean
  onCancel: () => void
  onConfirm: (receivedOn: string) => void
}) {
  const { t } = useTranslation('customers')
  const today = viennaToday()
  const [receivedOn, setReceivedOn] = useState(today)
  return (
    <div className='space-y-3 rounded-md border p-3' data-testid='gdpr-request-confirm'>
      <p className='text-sm font-medium'>{t('erasure.requestWarning')}</p>
      <div className='space-y-1.5'>
        <Label htmlFor={RECEIVED_ON_ID}>{t('erasure.receivedOn')}</Label>
        <DateField id={RECEIVED_ON_ID} value={receivedOn} minDate={EARLIEST_RECEIVED_ON} maxDate={today} onChange={setReceivedOn} />
      </div>
      <div className='flex flex-wrap gap-2'>
        <Button type='button' variant='outline' className='min-h-11 sm:min-h-9' data-action-exempt='ui-state' onClick={onCancel}>
          {t('erasure.cancelRequest')}
        </Button>
        <Button
          type='button'
          className='min-h-11 sm:min-h-9'
          disabled={busy}
          data-testid='gdpr-erasure-request-confirm-btn'
          data-action-id={ENTITY_ACTION_IDS.customerGdprRequestErasure}
          onClick={() => onConfirm(receivedOn)}
        >
          {t('erasure.confirmRequest')}
        </Button>
      </div>
    </div>
  )
}

function eraseDisabledKey(status: CustomerErasureStatus) {
  if (status.blockers.blocked) return 'erasure.disabledBlockedReason'
  if (status.erasureRequestedAt && !status.erasureResponseCompletedAt) return 'erasure.disabledReplyReason'
  return null
}

function EraseButton({ status, busy, onErase }: { status: CustomerErasureStatus; busy: boolean; onErase: () => void }) {
  const { t } = useTranslation('customers')
  const reasonKey = eraseDisabledKey(status)
  const reason = reasonKey ? t(reasonKey) : null
  return (
    <div className='flex flex-col items-stretch sm:items-end'>
      <Button
        type='button'
        variant='destructive'
        className='min-h-11 sm:min-h-9'
        disabled={reason !== null || busy}
        aria-describedby={disabledReasonDescribedBy(ERASE_REASON_ID, reason)}
        data-testid='gdpr-erasure-confirm-btn'
        data-action-id={ENTITY_ACTION_IDS.customerGdprErase}
        onClick={onErase}
      >
        {t('erasure.confirmErase')}
      </Button>
      <DisabledReason id={ERASE_REASON_ID} reason={reason} />
    </div>
  )
}

function ErasureDialogFooter({
  status,
  busy,
  confirmingRequest,
  onClose,
  onStartRequest,
  onErase,
}: {
  status: CustomerErasureStatus | undefined
  busy: boolean
  confirmingRequest: boolean
  onClose: () => void
  onStartRequest: () => void
  onErase: () => void
}) {
  const { t } = useTranslation('customers')
  const open = status && !status.erased ? status : null
  return (
    <DialogFooter className='flex-col gap-2 sm:flex-row sm:items-start'>
      <Button type='button' variant='outline' className='min-h-11 sm:min-h-9' onClick={onClose}>
        {t('erasure.close')}
      </Button>
      {open && !open.erasureRequestedAt && !confirmingRequest ? (
        <Button
          type='button'
          variant='secondary'
          className='min-h-11 sm:min-h-9'
          disabled={busy}
          data-testid='gdpr-erasure-request-btn'
          data-action-id={ENTITY_ACTION_IDS.customerGdprRequestErasure}
          onClick={onStartRequest}
        >
          {t('erasure.requestButton')}
        </Button>
      ) : null}
      {open ? <EraseButton status={open} busy={busy} onErase={onErase} /> : null}
    </DialogFooter>
  )
}

export function CustomerGdprErasureDialog({
  customerId,
  open,
  onOpenChange,
}: {
  customerId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('customers')
  const { data: status, isLoading, isError, error, refetch } = useCustomerErasureStatus(customerId, open)
  const requestMutation = useRequestCustomerErasure(customerId)
  const completeMutation = useCompleteErasureResponseTask(customerId)
  const eraseMutation = useEraseCustomer(customerId)
  const [confirmingRequest, setConfirmingRequest] = useState(false)

  const handleOpenChange = (next: boolean) => {
    if (!next) setConfirmingRequest(false)
    onOpenChange(next)
  }

  const handleRequestErasure = async (receivedOn: string) => {
    try {
      await requestMutation.mutateAsync(receivedOn ? { receivedOn } : {})
      setConfirmingRequest(false)
      toast.success(t('erasure.requestSuccess'))
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('erasure.requestFailed')))
    }
  }

  const handleCompleteReply = async () => {
    try {
      await completeMutation.mutateAsync()
      toast.success(t('erasure.responseCompleteSuccess'))
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('erasure.responseCompleteFailed')))
    }
  }

  const handleErase = async () => {
    try {
      await eraseMutation.mutateAsync()
      toast.success(t('erasure.eraseSuccess'))
      handleOpenChange(false)
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('erasure.eraseFailed')))
      void refetch()
    }
  }

  const busy = requestMutation.isPending || completeMutation.isPending || eraseMutation.isPending

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className='max-w-lg max-h-[90vh] overflow-y-auto' data-testid='gdpr-erasure-dialog'>
        <DialogHeader>
          <div className='flex items-center gap-2'>
            <DialogTitle>{t('erasure.dialogTitle')}</DialogTitle>
            <InfoHint label={t('erasure.legalHintLabel')}>
              {t('erasure.legalHintText')}
            </InfoHint>
          </div>
          <DialogDescription className='sr-only'>{t('erasure.dialogDescription')}</DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className='py-4 text-sm text-muted-foreground'>{t('detail.loading')}</p>
        ) : isError ? (
          <p className='py-4 text-sm text-destructive'>{getErrorMessage(error, t('erasure.loadFailed'))}</p>
        ) : status ? (
          <ErasureDialogBody
            status={status}
            onCompleteReply={() => void handleCompleteReply()}
            completing={completeMutation.isPending}
          />
        ) : null}

        {confirmingRequest ? (
          <RequestConfirmPanel
            busy={busy}
            onCancel={() => setConfirmingRequest(false)}
            onConfirm={(receivedOn) => void handleRequestErasure(receivedOn)}
          />
        ) : null}

        <ErasureDialogFooter
          status={status}
          busy={busy}
          confirmingRequest={confirmingRequest}
          onClose={() => handleOpenChange(false)}
          onStartRequest={() => setConfirmingRequest(true)}
          onErase={() => void handleErase()}
        />
      </DialogContent>
    </Dialog>
  )
}

export function CustomerGdprErasureCard({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const allowed = canEraseCustomer(access)
  const [dialogOpen, setDialogOpen] = useState(false)
  const { data: status } = useCustomerErasureStatus(customerId, allowed)
  const actions = createCustomerPageActions(t)
  const actionNavigation = useRecordActionNavigation()

  const dialogActionIds = [
    ENTITY_ACTION_IDS.customerGdprErase,
    ENTITY_ACTION_IDS.customerGdprRequestErasure,
    ENTITY_ACTION_IDS.customerGdprCompleteResponse,
  ]
  useActionParamOpen(allowed ? dialogActionIds : [], () => {
    setDialogOpen(true)
  })

  if (!allowed) return null

  return (
    <Card data-testid='customer-gdpr-erasure-card'>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            <ShieldAlert className='h-4 w-4 text-muted-foreground' />
            <CardTitle>{t('erasure.cardTitle')}</CardTitle>
            <InfoHint label={t('erasure.legalHintLabel')}>
              {t('erasure.legalHintText')}
            </InfoHint>
          </div>
          {status ? <ErasureStateBadge status={status} /> : null}
        </div>
      </CardHeader>
      <CardContent className='space-y-3'>
        {status?.state === 'READY_FOR_ERASURE' ? (
          <p className='text-sm font-medium' data-testid='gdpr-card-ready-text'>
            {t('erasure.readyBanner')}
          </p>
        ) : status?.erasureRequestedAt && status.erasureResponseDueAt ? (
          <p className='text-sm text-muted-foreground' data-testid='gdpr-card-pending-text'>
            {t('erasure.pendingSummary', {
              requestedAt: formatDate(status.erasureRequestedAt),
              dueAt: formatDate(status.erasureResponseDueAt),
            })}
          </p>
        ) : (
          <p className='text-sm text-muted-foreground'>{t('erasure.cardDescription')}</p>
        )}
        <RegistryActionButton
          variant='destructive'
          className='min-h-11 sm:min-h-9'
          action={actions.gdprErase}
          record={{ id: customerId }}
          runContext={actionNavigation}
          access={access}
        />
        <CustomerGdprErasureDialog customerId={customerId} open={dialogOpen} onOpenChange={setDialogOpen} />
      </CardContent>
    </Card>
  )
}
