import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  fetchEInvoiceArtifact,
  useEInvoiceStatus,
  useSendEInvoice,
  type EInvoiceArtifact,
  type EInvoiceParentPath,
  type EInvoiceStatus,
} from '@/api/e-invoice'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import {
  createEInvoiceDocumentActions,
  type EInvoiceDocumentContext,
  type EInvoiceDocumentRecord,
} from '@/features/actions/e-invoice-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { triggerBlobDownload } from '@/lib/download'
import { CardPlaceContext, cn } from '@/lib/utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { generateId } from '@/lib/id'

// The API types these as strings; the locale files list every value the server writes.
type Publication = 'PENDING' | 'VERIFYING' | 'RETRYABLE' | 'QUARANTINED' | 'READY'
type DeliveryState = 'PENDING' | 'SENDING' | 'RETRYABLE' | 'SENT' | 'HELD' | 'REVIEW' | 'FAILED'
type Blocker =
  | 'NOT_READY'
  | 'NO_EMAIL'
  | 'RELEASE_EVIDENCE_MISSING'
  | 'CHANNEL_APPROVAL_MISSING'
  | 'PROFILE_INACTIVE'
  | 'APPROVAL_EXPIRED'
  | 'RECIPIENT_PROFILE_CHANGED'

/** Delivery codes with their own text; any other code comes from the e-mail provider. */
const DELIVERY_REASONS = {
  RELEASE_EVIDENCE_MISSING: 'eInvoice.document.blockers.RELEASE_EVIDENCE_MISSING',
  CHANNEL_APPROVAL_MISSING: 'eInvoice.document.blockers.CHANNEL_APPROVAL_MISSING',
  PROFILE_INACTIVE: 'eInvoice.document.blockers.PROFILE_INACTIVE',
  APPROVAL_EXPIRED: 'eInvoice.document.blockers.APPROVAL_EXPIRED',
  RECIPIENT_PROFILE_CHANGED: 'eInvoice.document.blockers.RECIPIENT_PROFILE_CHANGED',
  PUBLICATION_NOT_READY: 'eInvoice.document.blockers.NOT_READY',
  REQUESTER_NOT_AUTHORIZED: 'eInvoice.document.reasons.REQUESTER_NOT_AUTHORIZED',
  RECIPIENT_MISSING: 'eInvoice.document.reasons.RECIPIENT_MISSING',
  EMAIL_DISABLED: 'eInvoice.document.reasons.EMAIL_DISABLED',
  ARCHIVE_UNAVAILABLE: 'eInvoice.document.reasons.ARCHIVE_UNAVAILABLE',
} as const

/** The other states say it themselves: sent, waiting, or an unknown outcome to check. */
const STATES_WITH_REASON: readonly string[] = ['HELD', 'RETRYABLE', 'FAILED']

function deliveryReasonKey(state: string, code: string | null) {
  if (!code || !STATES_WITH_REASON.includes(state)) return null
  return DELIVERY_REASONS[code as keyof typeof DELIVERY_REASONS] ?? 'eInvoice.document.reasons.PROVIDER'
}

const REASON_ID = 'e-invoice-send-reason'
const ENTITY = { invoices: 'invoice', 'credit-notes': 'credit_note' } as const

/** Why the send button is disabled, as a key below `eInvoice.document.blockers`. */
function sendBlocker(status: EInvoiceStatus): Blocker | null {
  if (status.publication !== 'READY') return 'NOT_READY'
  if (status.delivery_blocker) return status.delivery_blocker as Blocker
  return status.recipient_email ? null : 'NO_EMAIL'
}

function useDocumentContext(parent: EInvoiceParentPath, id: string, number: string, status: EInvoiceStatus | undefined) {
  const { t } = useTranslation('common')
  const send = useSendEInvoice(parent, id)
  // Kept until the server answered, so a repeat after a lost response cannot send twice.
  const idempotencyKey = React.useRef<string | null>(null)
  const customerId = status?.recipient_customer_id
  const { mutateAsync } = send

  const context = React.useMemo<EInvoiceDocumentContext>(
    () => ({
      download: async (kind: EInvoiceArtifact) => {
        const failed = t('eInvoice.document.downloadFailed')
        try {
          const blob = await fetchEInvoiceArtifact(parent, id, kind, failed)
          triggerBlobDownload(blob, `${number}.${kind === 'xml' ? 'xml' : 'pdf'}`)
        } catch (error) {
          toast.error(getErrorMessage(error, failed))
        }
      },
      send: async () => {
        if (!customerId) return
        idempotencyKey.current ??= generateId()
        try {
          await mutateAsync({ customerId, idempotencyKey: idempotencyKey.current })
          idempotencyKey.current = null
          toast.success(t('eInvoice.document.sent'))
        } catch (error) {
          toast.error(getErrorMessage(error, t('eInvoice.document.sendFailed')))
        }
      },
    }),
    [t, parent, id, number, customerId, mutateAsync],
  )
  return { context, isSending: send.isPending }
}

/** Beside a record the panel draws the frame. */
function CardFrame({ className, ...props }: React.ComponentProps<'section'>) {
  const inPanel = React.useContext(CardPlaceContext) === 'side'
  return <section className={cn(inPanel ? 'px-4 py-3 text-sm' : 'rounded-lg border p-4', className)} {...props} />
}

/** 44 px, except in the side panel with a mouse. */
const useButtonSize = () => (React.useContext(CardPlaceContext) === 'side' ? SIDE_ACTION : 'min-h-11')

type CardButtonProps = React.ComponentProps<typeof RegistryActionButton<EInvoiceDocumentRecord, EInvoiceDocumentContext>>

/** Beside a record: the button size of the side panel, and the main button of the page is the only filled one. */
function CardButton({ variant, ...props }: CardButtonProps) {
  const inPanel = React.useContext(CardPlaceContext) === 'side'
  return <RegistryActionButton {...props} variant={inPanel ? 'outline' : variant} className={cn('w-fit max-sm:w-full', useButtonSize())} />
}

function DeliveryHistory({ deliveries }: { deliveries: NonNullable<EInvoiceStatus['deliveries']> }) {
  const { t } = useTranslation('common')
  if (deliveries.length === 0) return null
  return (
    <div className="space-y-1">
      <h3 className="text-sm font-medium">{t('eInvoice.document.history')}</h3>
      <ul className="space-y-1 text-sm">
        {deliveries.map((delivery) => {
          const reasonKey = deliveryReasonKey(delivery.state, delivery.rule_id)
          return (
            <li key={delivery.id} className="flex flex-wrap gap-x-2">
              <span className="text-muted-foreground">{formatDateTime(delivery.created_at)}</span>
              <span>{t(`eInvoice.document.delivery.${delivery.state as DeliveryState}`)}</span>
              {reasonKey ? <span className="text-muted-foreground">{t(reasonKey)}</span> : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function DocumentPanel({ parent, id, number, status }: { parent: EInvoiceParentPath; id: string; number: string; status: EInvoiceStatus }) {
  const { t } = useTranslation('common')
  const access = useActionAccess()
  const actions = React.useMemo(() => createEInvoiceDocumentActions(t, parent), [t, parent])
  const definitions = React.useMemo(() => [actions.xml, actions.pdf, actions.send], [actions])
  const { context, isSending } = useDocumentContext(parent, id, number, status)
  const blocker = sendBlocker(status)
  const record = React.useMemo<EInvoiceDocumentRecord>(
    () => ({ id, kinds: status.kinds ?? [], sendable: blocker === null, recipientEmail: status.recipient_email ?? null }),
    [id, status, blocker],
  )
  usePublishCurrentRecordActions(ENTITY[parent], record, definitions, context, access, number)
  const reason = blocker && actions.send.isAllowed(access) ? t(`eInvoice.document.blockers.${blocker}`) : null
  const buttonProps = { record, runContext: context, access }

  return (
    <CardFrame className="space-y-3" data-testid="e-invoice-document">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t('eInvoice.document.title')}</h2>
        {status.profile_code === 'XRECHNUNG_CII_3_0' ? (
          <InfoHint label={t('eInvoice.document.previewLabel')}>{t('eInvoice.document.preview')}</InfoHint>
        ) : null}
        <Badge variant={status.publication === 'QUARANTINED' ? 'destructive' : 'secondary'}>
          {t(`eInvoice.document.publication.${status.publication as Publication}`)}
        </Badge>
        {/* Only a quarantine has a rule worth quoting to support; other codes are internal. */}
        {status.publication === 'QUARANTINED' && status.rule_id ? (
          <span className="text-sm text-muted-foreground">{t('eInvoice.document.ruleId', { rule: status.rule_id })}</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-start gap-2 max-sm:flex-col max-sm:items-stretch">
        <CardButton action={actions.xml} {...buttonProps} />
        <CardButton action={actions.pdf} {...buttonProps} />
        <div className="flex flex-col gap-1">
          <CardButton
            action={actions.send}
            {...buttonProps}
            variant="default"
            whenUnavailable="disable"
            loading={isSending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          />
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </div>
      <DeliveryHistory deliveries={status.deliveries ?? []} />
    </CardFrame>
  )
}

/**
 * The archived e-invoice of an invoice or a credit note (AUT-4300): state, downloads and e-mail
 * delivery. Renders nothing for an ordinary document.
 */
export function EInvoiceDocumentCard({ parent, id, number }: { parent: EInvoiceParentPath; id: string; number: string }) {
  const { t } = useTranslation('common')
  const { data, isError, refetch } = useEInvoiceStatus(parent, id)
  const buttonSize = useButtonSize()

  if (isError && !data) {
    return (
      <CardFrame className="flex flex-wrap items-center gap-2" role="alert">
        <p className="text-sm text-destructive">{t('eInvoice.document.loadFailed')}</p>
        <Button type="button" variant="outline" className={buttonSize} data-action-exempt="ui-state" onClick={() => void refetch()}>
          {t('actions.retry')}
        </Button>
      </CardFrame>
    )
  }
  if (!data?.structured) return null
  return <DocumentPanel key={`${parent}:${id}`} parent={parent} id={id} number={number} status={data} />
}
