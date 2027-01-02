import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { useCustomer, useUpdateCustomer } from '@/api/customers'
import type { components } from '@/api/generated/openapi'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import type { Customer } from '@/api/types'
import type { SignatureInput } from '@/api/estimate-signature'
import {
  AutosignSendButtons,
  AutosignTabletChoice,
  useEstimateAutosignOptions,
} from '@/components/workshop/EstimateSendAutosign'
import {
  EstimatePrivacyAlongsideHint,
  useEstimatePrivacyAlongside,
} from '@/components/workshop/EstimatePrivacyAlongside'
import {
  EstimateIntakeQuestion,
  useIntakeQuestion,
  type IntakeChannel,
} from '@/components/workshop/EstimateIntakeQuestion'
import { getErrorBody } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { EstimateSendBlockedReason } from '@/components/workshop/EstimateSendBlockedReason'
import { focusInvalidLineField } from '@/features/workshop/invalid-line-fields'
import { useEstimateSendGate } from '@/features/workshop/useEstimateSendGate'
import { SendOutcomeUnknownError } from '@/features/workshop/estimate-send-recovery'
import { formatEstimateMoney } from '@/features/workshop/workshop-estimate-decision'
import { disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  getMissingCustomerFields,
  isAddressField,
  missingCustomerFieldLabels,
  type MissingCustomerField,
} from '@/lib/customer-identity-error'

/** How the version reaches the customer: an emailed link, printed and handed over at the counter, or with autosign. */
export type EstimateSendChannel = 'EMAIL' | 'IN_PERSON' | 'AUTOSIGN'

/** Id of the placeholder for a revision that is only created when the advisor confirms the send (AUT-1923). */
export const PENDING_REVISION_ID = 'pending-revision'

export type EstimateSendCustomer = components['schemas']['WorkshopCustomerSummaryDto']

export function describeSendError(error: unknown): string {
  if (error instanceof SendOutcomeUnknownError) return i18n.t('estimateSend.noConnection', { ns: 'workshop' })
  const body = getErrorBody(error)
  const code = body?.code
  if (code) {
    const key = `estimateSend.errors.${code}`
    if (i18n.exists(key, { ns: 'workshop' })) {
      return String(i18n.t(key as never, { ns: 'workshop' }))
    }
  }
  return i18n.t('estimateSend.genericError', { ns: 'workshop' })
}

function SendErrorAlert({
  message,
  missingFields,
  customerId,
}: {
  message: string | null
  missingFields: MissingCustomerField[]
  customerId?: string
}) {
  const { t } = useTranslation('workshop')
  if (!message) return null
  return (
    <Alert variant='destructive'>
      <AlertDescription>{message}</AlertDescription>
      {missingFields.length > 0 && customerId && (
        <Link
          to={`/customers/${encodeURIComponent(customerId)}`}
          className='inline-flex min-h-11 items-center font-medium underline underline-offset-2'
        >
          {missingFields.some(isAddressField) ? t('issueConfirm.addAddress') : t('issueConfirm.openCustomer')}
        </Link>
      )}
    </Alert>
  )
}

function describeSendFailure(
  error: unknown,
  missing: MissingCustomerField[],
  t: (key: 'issueConfirm.customerIncomplete', options: { fields: string }) => string,
): string {
  if (missing.length === 0) return describeSendError(error)
  return t('issueConfirm.customerIncomplete', { fields: missingCustomerFieldLabels(missing, (key) => String(i18n.t(key))) })
}

interface EstimateSendDialogProps {
  version: WorkshopEstimateVersionSummary | null
  customer: EstimateSendCustomer | null
  /** The order of the estimate; only context for the privacy declaration sent along (AUT-2736). */
  workshopOrderId?: string
  isSending: boolean
  /** Gross total of what would be sent now (AUT-3874). */
  totalGross?: string | null
  /** The total is being read again. */
  totalRefreshing?: boolean
  /** Ask once per order whether the private customer was in the shop (AUT-3885). */
  intakeQuestionRequired?: boolean
  /** The stored answer already closes signing links for this order (AUT-3885). */
  remoteLinkBlocked?: boolean
  /** A private customer who was never in the shop can order by emailed link (AUT-4239). */
  remoteLinkOrderPossible?: boolean
  /** Sends the version. Rejects with the API error, which the dialog shows. */
  onSend: (
    version: WorkshopEstimateVersionSummary,
    channel: EstimateSendChannel,
    signature?: SignatureInput,
    intakeChannel?: IntakeChannel,
  ) => Promise<void>
  onClose: () => void
}

interface BodyProps extends Omit<EstimateSendDialogProps, 'version'> {
  version: WorkshopEstimateVersionSummary
}

function SendRecipientSummary({ email }: { email: string }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <dl className='space-y-1'>
        <div className='flex gap-2'>
          <dt className='text-muted-foreground'>{t('estimateSend.recipient')}</dt>
          <dd className='min-w-0 break-words font-medium'>{email || '—'}</dd>
        </div>
        <div className='flex gap-2'>
          <dt className='text-muted-foreground'>{t('estimateSend.validity')}</dt>
          <dd className='font-medium'>{t('estimateSend.validityValue')}</dd>
        </div>
      </dl>
      {!email && <p className='text-muted-foreground'>{t('estimateSend.emailMissing')}</p>}
    </>
  )
}

function EmailConfirmation({
  required,
  checked,
  disabled,
  onChange,
}: {
  required: boolean
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  if (!required) return null
  return (
    <div className='flex items-start gap-2'>
      <Checkbox
        id='estimate-send-email-confirmed'
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <Label htmlFor='estimate-send-email-confirmed' className='font-normal leading-snug'>
        {t('estimateSend.emailConfirmed')}
      </Label>
    </div>
  )
}

function useEstimateSend({
  version,
  customer,
  needsConfirmation,
  intakeChannel,
  onSend,
}: Pick<BodyProps, 'version' | 'customer' | 'onSend'> & { needsConfirmation: boolean; intakeChannel?: IntakeChannel }) {
  const { t } = useTranslation('workshop')
  const updateCustomer = useUpdateCustomer()
  const [error, setError] = useState<string | null>(null)
  const [missingFields, setMissingFields] = useState<MissingCustomerField[]>([])
  const [working, setWorking] = useState<EstimateSendChannel | null>(null)

  const handleSend = async (channel: EstimateSendChannel, signature?: SignatureInput) => {
    setError(null)
    setMissingFields([])
    setWorking(channel)
    try {
      if (channel === 'EMAIL' && needsConfirmation && customer) {
        await updateCustomer.mutateAsync({ id: customer.id, data: { contact_email_ok: true } })
      }
      await onSend(version, channel, signature, intakeChannel)
    } catch (sendError: unknown) {
      const missing = getMissingCustomerFields(sendError)
      setMissingFields(missing)
      setError(describeSendFailure(sendError, missing, t))
    } finally {
      setWorking(null)
    }
  }
  return { error, missingFields, working, handleSend }
}

/** The customer's address and whether the advisor must confirm that it may be used. */
function useSendRecipient(customer: BodyProps['customer']) {
  const customerQuery = useCustomer<Customer>(customer?.id ?? '')
  const email = (customerQuery.data?.email ?? customer?.email ?? '').trim()
  const needsConfirmation = email.length > 0 && customerQuery.data?.contact_email_ok !== true
  return { email, needsConfirmation, isLoading: customerQuery.isLoading }
}

/** The link can be mailed to a known address that the customer confirmed, now or earlier. */
function canSendByEmail(recipient: ReturnType<typeof useSendRecipient>, emailConfirmed: boolean): boolean {
  if (recipient.isLoading || recipient.email.length === 0) return false
  return !recipient.needsConfirmation || emailConfirmed
}

/** One send button; it reads "Wird gesendet…" while its own channel is working. */
function SendChannelButton({
  channel,
  working,
  label,
  variant,
  disabled,
  describedBy,
  onSend,
}: {
  describedBy?: string
  channel: EstimateSendChannel
  working: EstimateSendChannel | null
  label: string
  variant?: 'outline'
  disabled: boolean
  onSend: (channel: EstimateSendChannel) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Button variant={variant} className='min-h-11' onClick={() => onSend(channel)} disabled={disabled} aria-describedby={describedBy}>
      {working === channel ? t('estimateSend.sending') : label}
    </Button>
  )
}

function SendFooter({
  autosign,
  working,
  busy,
  canEmail,
  blockedReasonId,
  remoteBlocked,
  onSend,
  onClose,
}: {
  remoteBlocked: boolean
  /** Set while nothing can be sent; the id of the line that says why. */
  blockedReasonId?: string
  autosign: ReturnType<typeof useEstimateAutosignOptions>
  working: EstimateSendChannel | null
  busy: boolean
  canEmail: boolean
  onSend: (channel: EstimateSendChannel, signature?: SignatureInput) => Promise<void>
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <DialogFooter className='sm:flex-wrap sm:space-x-0 sm:gap-2'>
      <Button variant='outline' className='min-h-11' onClick={onClose} disabled={busy}>
        {t('estimateSend.cancel')}
      </Button>
      <SendChannelButton
        channel='EMAIL'
        working={working}
        label={t('estimateSend.sendEmail')}
        variant='outline'
        disabled={!canEmail || blockedReasonId !== undefined}
        describedBy={blockedReasonId}
        onSend={(channel) => void onSend(channel)}
      />
      <SendChannelButton
        channel='IN_PERSON'
        working={working}
        label={t('estimateSend.printHandOver')}
        disabled={busy || blockedReasonId !== undefined}
        describedBy={blockedReasonId}
        onSend={(channel) => void onSend(channel)}
      />
      <AutosignSendButtons
        autosign={autosign}
        busy={busy || blockedReasonId !== undefined}
        remoteBlocked={remoteBlocked}
        onSend={(signature) => void onSend('AUTOSIGN', signature)}
      />
    </DialogFooter>
  )
}

const SEND_BLOCKED_REASON_ID = 'estimate-send-blocked-reason'

/** The amount the customer will see, e.g. "Version 1 · € 300,00 brutto"; hidden while it may be outdated. */
function SendAmount({ version, totalGross }: { version: number; totalGross: string | null }) {
  const { t } = useTranslation('workshop')
  if (!totalGross) return null
  return (
    <p className='font-medium tabular-nums' data-testid='estimate-send-amount'>
      {t('estimateSend.amount', { version, amount: formatEstimateMoney(totalGross) })}
    </p>
  )
}

/** Blocks sending while the lines are invalid or unsaved; "Go to field" closes the dialog and focuses the field. */
function useDialogSendGate({
  totalGross = null,
  totalRefreshing = false,
  busy,
  unanswered,
  onClose,
}: Pick<BodyProps, 'totalGross' | 'totalRefreshing' | 'onClose'> & { busy: boolean; unanswered: string | null }) {
  const gate = useEstimateSendGate(totalRefreshing)
  // While a send runs, the buttons read "Wird gesendet…" and need no second reason.
  const reason = busy ? null : (gate.reason ?? unanswered)
  const jumpRequested = useRef(false)
  const jump = () => {
    jumpRequested.current = true
    onClose()
  }
  const onCloseAutoFocus = (event: Event) => {
    if (!jumpRequested.current) return
    event.preventDefault()
    focusInvalidLineField()
  }
  return {
    reason,
    shownTotal: gate.saving ? null : totalGross,
    jump: gate.invalid ? jump : undefined,
    onCloseAutoFocus,
    reasonId: disabledReasonDescribedBy(SEND_BLOCKED_REASON_ID, reason),
  }
}

/** The advisor's tick for an address that still needs confirming, and whether "send by email" is open. */
function useEmailConfirmation(recipient: ReturnType<typeof useSendRecipient>, busy: boolean) {
  const [emailConfirmed, setEmailConfirmed] = useState(false)
  return { emailConfirmed, setEmailConfirmed, canEmail: !busy && canSendByEmail(recipient, emailConfirmed) }
}

/** Stored on the order, or just answered "Nein" in this dialog (AUT-3885). */
function blocksRemoteLink(stored: boolean | undefined, answer: string | null | undefined): boolean {
  return stored === true || answer === 'REMOTE_ONLY'
}

function EstimateSendDialogBody({
  version,
  customer,
  workshopOrderId,
  isSending,
  totalGross,
  totalRefreshing,
  intakeQuestionRequired,
  remoteLinkBlocked,
  remoteLinkOrderPossible,
  onSend,
  onClose,
}: BodyProps) {
  const { t } = useTranslation('workshop')
  const recipient = useSendRecipient(customer)
  const { email, needsConfirmation } = recipient
  const autosign = useEstimateAutosignOptions(version.id, version.id !== PENDING_REVISION_ID)
  const alongside = useEstimatePrivacyAlongside(customer?.id, workshopOrderId, autosign.options?.legalEntityId, autosign.options !== null)
  const visit = useIntakeQuestion(intakeQuestionRequired)
  const { error, missingFields, working, handleSend } = useEstimateSend({
    version,
    customer,
    needsConfirmation,
    intakeChannel: visit.answer,
    onSend: alongside.after(onSend),
  })
  const busy = working !== null || isSending
  const { emailConfirmed, setEmailConfirmed, canEmail } = useEmailConfirmation(recipient, busy)
  const gate = useDialogSendGate({ totalGross, totalRefreshing, busy, unanswered: visit.unanswered, onClose })

  return (
    <DialogContent className='sm:max-w-xl' onCloseAutoFocus={gate.onCloseAutoFocus}>
      <DialogHeader>
        <DialogTitle>{t('estimateSend.title', { version: version.version })}</DialogTitle>
        <DialogDescription>{t('estimateSend.description')}</DialogDescription>
      </DialogHeader>

      <div className='space-y-4 text-sm'>
        <SendAmount version={version.version} totalGross={gate.shownTotal} />
        <SendRecipientSummary email={email} />
        <EmailConfirmation required={needsConfirmation} checked={emailConfirmed} disabled={busy} onChange={setEmailConfirmed} />
        <EstimateIntakeQuestion question={visit} disabled={busy} remoteLinkOrderPossible={remoteLinkOrderPossible} />
        <AutosignTabletChoice autosign={autosign} disabled={busy} />
        <EstimatePrivacyAlongsideHint alongside={alongside} disabled={busy} />
        <SendErrorAlert message={error} missingFields={missingFields} customerId={customer?.id} />
        <EstimateSendBlockedReason id={SEND_BLOCKED_REASON_ID} reason={gate.reason} onJump={gate.jump} />
      </div>

      <SendFooter
        autosign={autosign}
        working={working}
        busy={busy}
        canEmail={canEmail}
        blockedReasonId={gate.reasonId}
        remoteBlocked={blocksRemoteLink(remoteLinkBlocked, visit.answer)}
        onSend={handleSend}
        onClose={onClose}
      />
    </DialogContent>
  )
}

/**
 * Send dialog for a DRAFT Kostenvoranschlag. The body mounts per open version, so its state starts fresh each time.
 * The customer's contact confirmation is read from the customer record, which the order summary does not carry.
 */
export function EstimateSendDialog({ version, ...rest }: EstimateSendDialogProps) {
  return (
    <Dialog
      open={version !== null}
      onOpenChange={(open) => {
        if (!open) rest.onClose()
      }}
    >
      {version && <EstimateSendDialogBody key={version.id} version={version} {...rest} />}
    </Dialog>
  )
}
