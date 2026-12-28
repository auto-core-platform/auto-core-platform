import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle } from 'lucide-react'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  CustomerBlockOverrideControl,
  customerBlockOf,
  useCustomerBlockOverrideDraft,
} from '@/components/customers/CustomerBlockOverrideControl'
import { EstimateCustomerFeedback } from '@/components/workshop/EstimateCustomerFeedback'
import { EstimatePreviewDialog } from '@/components/workshop/EstimatePreviewDialog'
import { EstimateNextSteps } from '@/components/workshop/EstimateNextSteps'
import { EstimateVersionDraftActions } from '@/components/workshop/EstimateVersionDraftActions'
import { EstimateSendDialog, PENDING_REVISION_ID } from '@/components/workshop/EstimateSendDialog'
import type { IntakeChannel } from '@/components/workshop/EstimateIntakeQuestion'
import { assertSentDespite } from '@/features/workshop/estimate-send-recovery'
import { EstimateSentChangeAlert } from '@/components/workshop/EstimateSentChangeAlert'
import { changedSentVersion } from '@/features/workshop/sent-estimate-change'
import { EstimateSignatureSection } from '@/components/workshop/EstimateSignatureSection'
import { ChangeEstimateDecisionDialog } from '@/components/workshop/ChangeEstimateDecisionDialog'
import { RecordEstimateDecisionDialog } from '@/components/workshop/RecordEstimateDecisionDialog'
import { RevokedDecisions } from '@/components/workshop/RevokedDecisions'
import { EstimateSendBlockedReason } from '@/components/workshop/EstimateSendBlockedReason'
import { focusInvalidLineField, useHasInvalidLineField } from '@/features/workshop/invalid-line-fields'
import { disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { EstimateCostFrame } from '@/components/workshop/EstimateCostFrame'
import { ApprovalLimitLine } from '@/components/workshop/ApprovalLimitLine'
import { RecordOverrunNoticeDialog } from '@/components/workshop/RecordOverrunNoticeDialog'
import type { EstimateSendChannel, EstimateSendCustomer } from '@/components/workshop/EstimateSendDialog'
import type { SignatureInput } from '@/api/estimate-signature'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { NEW_TASK_INPUT_ID } from '@/features/workshop/task-capture-anchor'
import { Button } from '@/components/ui/button'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderEstimateActions,
  latestDownloadableEstimateVersion,
  pendingVersionCoveringOverrun,
  type WorkOrderEstimateActionContext,
  type WorkOrderEstimateActionDefinition,
  type WorkOrderEstimateActionRecord,
} from '@/features/actions/work-order-estimate-actions'
import {
  fetchWorkshopEstimatePdfError,
  workshopEstimateKeys,
  useCreateWorkshopEstimate,
  useRecordWorkshopEstimateDecision,
  useRecordWorkshopOverrunNotice,
  useReviseWorkshopEstimate,
  useSendWorkshopEstimateVersion,
  draftPreviewState,
  useWorkshopEstimateVersion,
  useWorkshopOrderEstimate,
  workshopEstimatePdfFilename,
  workshopEstimatePdfPath,
} from '@/api/workshop-estimates'
import type {
  RecordWorkshopEstimateDecisionBody,
  RecordWorkshopOverrunNoticeBody,
  WorkshopEstimate,
  WorkshopEstimateOverrunWarning,
  WorkshopEstimateStatus,
  WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { getErrorMessage } from '@/lib/error-utils'
import { isWorkshopEstimateOrderOpen } from '@/features/workshop/workshop-estimate-permissions'
import {
  advisorChannelOptions,
  customerReactionOptions,
  describeApproval,
  estimateBadgeLabel,
  estimateStatusTone,
  formatEstimateMoney,
} from '@/features/workshop/workshop-estimate-decision'
import { formatDateTime, formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'
import { i18n } from '@/lib/i18n'
import type { TFunction } from 'i18next'

/** Phone: 44px target, and the label wraps instead of widening the page. */
const estimatePhoneButton = 'max-sm:h-auto max-sm:min-h-11 max-sm:min-w-0 max-sm:max-w-full max-sm:whitespace-normal'

/** The warning fields the overrun description reads. */
type DescribedOverrun = Pick<
  WorkshopEstimateOverrunWarning,
  'total_over_threshold' | 'new_work_lines' | 'approved_total_gross' | 'current_total_gross' | 'threshold_pct' | 'new_line_count'
>

function formatEstimateDateTime(value: string | null | undefined): string {
  return value ? formatDateTime(value) : '—'
}

function statusLabel(status: WorkshopEstimateStatus, t: TFunction<'workshop'>): string {
  return t(`estimateCard.status.${status}`)
}

/** The German label of a stored option value, or a dash when there is none. */
function optionLabel<T extends string>(
  options: ReadonlyArray<{ value: T; label: string }>,
  value: string | null | undefined,
): string {
  return options.find((option) => option.value === value)?.label ?? '—'
}

/** Overrun lines for the advisor. Threshold and amounts come from the backend overrun warning. */
export function describeEstimateOverrun(warning: DescribedOverrun): string[] {
  const t = i18n.getFixedT(i18n.language, 'workshop')
  const lines: string[] = []
  // The amounts and the percentage stand in the Kostenrahmen right above; the banner says only what crossed the line.
  if (warning.total_over_threshold) {
    lines.push(t('estimateCard.overrunTotalLine', { threshold: formatPercent(Number(warning.threshold_pct)) }))
  }
  if (warning.new_work_lines) {
    lines.push(t('estimateCard.overrunNewLines', { count: warning.new_line_count }))
  }
  return lines
}

export interface WorkshopEstimateCardProps {
  orderId: string
  orderStatus: string
  isLocked: boolean
  /**
   * Changes whenever the order's tasks or lines change. The overrun warning and the
   * DRAFT totals depend on them, so the estimate is re-read when this value changes.
   */
  orderRevision?: string
  /**
   * Who gets the estimate (AUT-4588). The send dialog shows its email and checks the contact confirmation; the block
   * fields are those of the order's customer, which the API checks on create.
   */
  customer?: EstimateSendCustomer | null
  /** The order's vehicle; the approved estimate's "Termin planen" opens the planner prefilled with it. */
  vehicleId?: string | null
}

/** The newest version, which the advisor's controls act on. The backend returns the versions oldest first. */
export function latestVersionOf(estimate: WorkshopEstimate | null): WorkshopEstimateVersionSummary | null {
  const versions = estimate?.versions ?? []
  return versions.length > 0 ? versions[versions.length - 1] : null
}

/** The chosen version as last read, so an open dialog follows the order (AUT-3878). */
function currentVersionOf(
  estimate: WorkshopEstimate | null,
  target: WorkshopEstimateVersionSummary | null,
): WorkshopEstimateVersionSummary | null {
  if (!target) return null
  return estimate?.versions.find((version) => version.id === target.id) ?? target
}

/** The overrun warning of the estimate, or null while none is loaded or none is flagged. */
function overrunOf(estimate: WorkshopEstimate | null): WorkshopEstimateOverrunWarning | null {
  return estimate?.overrun_warning ?? null
}

/** The customer is told about an overrun on an open order only, and only while the total is not yet told to them. */
function canNotifyCustomer(estimate: WorkshopEstimate | null, orderStatus: string, isLocked: boolean): boolean {
  return (
    !isLocked &&
    orderStatus !== 'INVOICED' &&
    overrunOf(estimate)?.requires_customer_notice === true &&
    pendingVersionCoveringOverrun(estimate) === null
  )
}

/** The controls the advisor sees for one estimate. The backend enforces the same rules; this only mirrors them. */
function estimateControls(estimate: WorkshopEstimate | null, orderStatus: string, isLocked: boolean) {
  const latest = latestVersionOf(estimate)
  const canEdit = !isLocked && isWorkshopEstimateOrderOpen(orderStatus)
  return {
    latest,
    canEdit,
    sendFeatureEnabled: estimate?.send_enabled ?? false,
    customerSendBlockers: estimate?.customer_send_blockers ?? [],
    sendEnabled:
      (estimate?.send_enabled ?? false) &&
      (estimate?.customer_send_blockers?.length ?? 0) === 0,
    canCreate: canEdit && estimate === null,
    canRevise: canEdit && latest !== null && latest.status !== 'DRAFT',
    canRecordDecision: canEdit && latest?.status === 'SENT',
    canNotifyOverrun: canNotifyCustomer(estimate, orderStatus, isLocked),
  }
}

/** The total of the open draft, live from its preview. A sent version has a fixed total and needs no read. */
function useLiveDraft(latest: WorkshopEstimateVersionSummary | null) {
  const query = useWorkshopEstimateVersion(latest?.status === 'DRAFT' ? latest.id : null)
  return { ...draftPreviewState(query.data), isLoading: query.isLoading }
}

/** AUT-1932: jump to the first task (or the new-task field) so the advisor can capture work or parts. */
function focusTaskCapture() {
  const task = document.querySelector<HTMLElement>('[data-workshop-task-id]')
  if (task) {
    task.scrollIntoView?.({ block: 'center' })
    return
  }
  const input = document.getElementById(NEW_TASK_INPUT_ID)
  input?.scrollIntoView?.({ block: 'center' })
  input?.focus()
}

function EstimateNoLinesHint() {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex flex-wrap items-center gap-2' data-testid='estimate-no-lines-hint'>
      <p className='text-sm text-warning'>{t('estimateCard.noLines')}</p>
      <Button type='button' size='sm' variant='outline' className='min-h-11' onClick={focusTaskCapture}>
        {t('estimateCard.noLinesAction')}
      </Button>
    </div>
  )
}

interface EstimateHeaderProps {
  estimate: WorkshopEstimate | null
  latest: WorkshopEstimateVersionSummary | null
  busy: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
  createDisabled?: boolean
}

function EstimateHeader({
  estimate,
  latest,
  busy,
  actions,
  actionRecord,
  runContext,
  access,
  createDisabled = false,
}: EstimateHeaderProps) {
  const { t } = useTranslation('workshop')
  return (
    <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-3 space-y-0 pb-3'>
      <div className='min-w-0'>
        <CardTitle className='text-base font-semibold'>{t('estimateCard.title')}</CardTitle>
        {estimate && <p className='text-xs text-muted-foreground'>{estimate.estimate_number}</p>}
        {latest && latest.status !== 'DRAFT' && (
          <span data-testid='estimate-derived-badge' className='mt-1 inline-block'>
            <StatusBadge status={estimateStatusTone(latest.status)} label={estimateBadgeLabel(latest.status)} />
          </span>
        )}
      </div>
      <RegistryActionByIdButton
        definitions={actions}
        actionId={ENTITY_ACTION_IDS.workOrderCreateEstimate}
        record={actionRecord}
        runContext={runContext}
        access={access}
        size='sm'
        variant='outline'
        className={estimatePhoneButton}
        disabled={busy || createDisabled}
      />
      <RegistryActionByIdButton
        definitions={actions}
        actionId={ENTITY_ACTION_IDS.workOrderReviseEstimate}
        record={actionRecord}
        runContext={runContext}
        access={access}
        size='sm'
        variant='outline'
        className={estimatePhoneButton}
        disabled={busy}
      />
    </CardHeader>
  )
}

/** AUT-1919: a completed or invoiced order names the reason instead of the generic read-only text. */
function emptyStateKey(
  canEdit: boolean,
  orderStatus: string,
):
  | 'estimateCard.emptyEditable'
  | 'estimateCard.emptyClosed.invoiced'
  | 'estimateCard.emptyClosed.completed'
  | 'estimateCard.emptyReadonly' {
  if (canEdit) return 'estimateCard.emptyEditable'
  if (orderStatus === 'INVOICED') return 'estimateCard.emptyClosed.invoiced'
  if (orderStatus === 'COMPLETED') return 'estimateCard.emptyClosed.completed'
  return 'estimateCard.emptyReadonly'
}

interface EstimateLoadStateProps {
  isLoading: boolean
  isError: boolean
  error: unknown
  hasEstimate: boolean
  canEdit: boolean
  orderStatus: string
}

/** Loading, failure, or the empty state when the order has no estimate yet. Nothing when an estimate is shown. */
export function EstimateLoadState({ isLoading, isError, error, hasEstimate, canEdit, orderStatus }: EstimateLoadStateProps) {
  const { t } = useTranslation('workshop')
  if (isLoading) {
    return <p className='text-sm text-muted-foreground'>{t('estimateCard.loading')}</p>
  }
  if (isError) {
    return (
      <Alert variant='destructive'>
        <AlertTitle as='h3'>{t('estimateCard.loadErrorTitle')}</AlertTitle>
        <AlertDescription>{getErrorMessage(error, t('estimateCard.loadErrorFallback'))}</AlertDescription>
      </Alert>
    )
  }
  if (hasEstimate) {
    return null
  }
  return (
    <p className='text-sm text-muted-foreground' data-testid='estimate-empty-state'>
      {t(emptyStateKey(canEdit, orderStatus))}
    </p>
  )
}

/** The notice the customer got: when, by which channel, how they reacted, and the advisor's note (AUT-355). */
function OverrunNoticeLine({ overrun }: { overrun: WorkshopEstimateOverrunWarning }) {
  const { t } = useTranslation('workshop')
  const channel = optionLabel(advisorChannelOptions(), overrun.notified_channel)
  const reaction = optionLabel(customerReactionOptions(), overrun.customer_reaction)
  const note = overrun.note ? t('estimateCard.overrunNoticeNote', { note: overrun.note }) : ''
  return (
    <p className='mt-2 text-xs' data-testid='estimate-overrun-notice'>
      {t('estimateCard.overrunNoticeLine', {
        date: formatEstimateDateTime(overrun.notified_at),
        channel,
        reaction,
        note,
      })}
    </p>
  )
}

/**
 * What the card shows for an overrun (AUT-2655): the warning follows the estimates list rule "Weicht ab" (over the
 * threshold and the customer not told the current total); a declined notice keeps it. A notice for the current total
 * leaves one quiet line; anything else shows nothing.
 */
function overrunDisplay(overrun: WorkshopEstimateOverrunWarning): 'banner' | 'settled' | 'none' {
  if (overrun.customer_reaction === 'DECLINED') return 'banner'
  if (overrun.requires_customer_notice) return overrun.total_over_threshold ? 'banner' : 'none'
  return overrun.notified_at === null ? 'none' : 'settled'
}

/** The quiet line that replaces the warning once the customer agreed to the current total. */
function OverrunSettledLine({ overrun }: { overrun: WorkshopEstimateOverrunWarning }) {
  const { t } = useTranslation('workshop')
  return (
    <p className='text-sm text-muted-foreground' data-testid='estimate-overrun-settled'>
      {t('estimateCard.overrunSettledLine', {
        amount: formatEstimateMoney(overrun.notified_amount_gross ?? overrun.current_total_gross),
        channel: optionLabel(advisorChannelOptions(), overrun.notified_channel),
        reaction: optionLabel(customerReactionOptions(), overrun.customer_reaction),
        date: formatEstimateDateTime(overrun.notified_at),
      })}
    </p>
  )
}

interface EstimateOverrunBannerProps {
  overrun: WorkshopEstimateOverrunWarning | null
  /** The sent version that already covers the current total, when the customer's answer is still open. */
  pendingVersion: WorkshopEstimateVersionSummary | null
  busy: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
}

/** The overrun against the approved estimate, with the two answers to it: tell the customer, or send a revised estimate. */
function EstimateOverrunBanner({
  overrun,
  pendingVersion,
  busy,
  actions,
  actionRecord,
  runContext,
  access,
}: EstimateOverrunBannerProps) {
  const { t } = useTranslation('workshop')
  const lines = overrun ? describeEstimateOverrun(overrun) : []
  if (!overrun || lines.length === 0) {
    return null
  }
  const display = overrunDisplay(overrun)
  if (display === 'none') {
    return null
  }
  if (display === 'settled') {
    return <OverrunSettledLine overrun={overrun} />
  }
  return (
    <Alert className='border-warning/40 bg-warning/10 text-warning [&>svg]:text-warning' data-testid='estimate-overrun-banner'>
      <AlertTriangle className='h-4 w-4' />
      <AlertTitle as='h3'>{t('estimateCard.overrunBannerTitle')}</AlertTitle>
      <AlertDescription>
        <ul className='list-disc pl-4 space-y-1'>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {overrun.notified_at && <OverrunNoticeLine overrun={overrun} />}
        {pendingVersion && (
          <p className='mt-2 text-sm font-medium' data-testid='estimate-overrun-pending'>
            {t('estimateCard.overrunPendingLine', {
              version: pendingVersion.version,
              amount: formatEstimateMoney(pendingVersion.total_gross),
              date: formatEstimateDateTime(pendingVersion.sent_at),
            })}
          </p>
        )}
        <div className='mt-3 flex min-w-0 max-w-full flex-wrap gap-2'>
          {pendingVersion && (
            <RegistryActionByIdButton
              definitions={actions}
              actionId={ENTITY_ACTION_IDS.workOrderRecordEstimateDecision}
              record={actionRecord}
              runContext={runContext}
              access={access}
              size='sm'
              variant='outline'
              showIcon={false}
              className={estimatePhoneButton}
            />
          )}
          <RegistryActionByIdButton
            definitions={actions}
            actionId={ENTITY_ACTION_IDS.workOrderNotifyEstimateOverrun}
            record={actionRecord}
            runContext={runContext}
            access={access}
            size='sm'
            variant='outline'
            showIcon={false}
            className={estimatePhoneButton}
          />
          <RegistryActionByIdButton
            definitions={actions}
            actionId={ENTITY_ACTION_IDS.workOrderReviseAndSendEstimate}
            record={actionRecord}
            runContext={runContext}
            access={access}
            size='sm'
            variant='outline'
            className={estimatePhoneButton}
            disabled={busy}
          />
        </div>
      </AlertDescription>
    </Alert>
  )
}

/** The overrun banner already offers the revised send, so the change notice does not repeat the button. */
function overrunOffersRevision(estimate: WorkshopEstimate | null): boolean {
  const overrun = overrunOf(estimate)
  if (!overrun || describeEstimateOverrun(overrun).length === 0) return false
  return overrunDisplay(overrun) === 'banner'
}

/** AUT-3878: the order changed while the customer still holds the sent version. */
function EstimateSentChangeNotice({
  estimate,
  actions,
  busy,
  actionRecord,
  runContext,
  access,
}: {
  estimate: WorkshopEstimate | null
  busy: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
}) {
  const { t } = useTranslation('workshop')
  return (
    <EstimateSentChangeAlert version={changedSentVersion(estimate)}>
      {!overrunOffersRevision(estimate) && (
        <div className='mt-2 flex min-w-0 max-w-full flex-wrap gap-2'>
          <RegistryActionByIdButton
            definitions={actions}
            actionId={ENTITY_ACTION_IDS.workOrderReviseAndSendEstimate}
            record={actionRecord}
            runContext={runContext}
            access={access}
            size='sm'
            variant='outline'
            className={estimatePhoneButton}
            disabled={busy}
            label={t('estimateCard.sentChange.sendNewVersion')}
          />
        </div>
      )}
    </EstimateSentChangeAlert>
  )
}

/** The line under a version number: a draft says so, a sent version says when it went out and until when it is valid. */
function versionSubline(version: WorkshopEstimateVersionSummary, t: TFunction<'workshop'>): string {
  if (version.status === 'DRAFT') {
    return t('estimateCard.versionDraftSubline')
  }
  // AUT-4737: approved on the phone without ever being sent.
  if (!version.sent_at) {
    return t('estimateCard.versionNotSentSubline')
  }
  const values = { sent: formatEstimateDateTime(version.sent_at), validUntil: formatEstimateDateTime(version.valid_until) }
  // A withdrawn decision leaves the version without an end of validity.
  const key = version.valid_until ? 'versionSentSubline' : 'versionSentSublineOpen'
  if (!version.sent_channel) return t(`estimateCard.${key}`, values)
  return t(`estimateCard.${key}Channel`, {
    ...values,
    channel: t(`estimateCard.sentChannel.${version.sent_channel}`),
  })
}

/** The gross total of a version. A draft shows the live preview, since its total is not fixed until it is sent. */
export function VersionTotal({ version, liveDraftTotal }: { version: WorkshopEstimateVersionSummary; liveDraftTotal: string | null }) {
  const { t } = useTranslation('workshop')
  if (version.status !== 'DRAFT') {
    return (
      <span className='text-sm tabular-nums'>
        {t('estimateCard.gross', { amount: formatEstimateMoney(version.total_gross) })}
      </span>
    )
  }
  return (
    <span className='text-sm tabular-nums'>
      {t('estimateCard.gross', { amount: formatEstimateMoney(liveDraftTotal) })}
      <span className='ml-1 text-xs text-muted-foreground'>{t('estimateCard.preview')}</span>
    </span>
  )
}

function SendVersionButton({
  visible,
  canSend,
  busy,
  actions,
  actionRecord,
  runContext,
  access,
  onSend,
}: {
  /** Only the newest draft of an order that can still send is offered (AUT-2023). */
  visible: { isDraft: boolean; isLatest: boolean; orderClosed: boolean }
  canSend: boolean
  busy: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
  onSend: () => void
}) {
  const { t } = useTranslation('workshop')
  const rowContext = useMemo<WorkOrderEstimateActionContext>(
    () => ({
      ...runContext,
      page: { ...runContext.page, sendEstimate: onSend },
    }),
    [onSend, runContext],
  )
  // AUT-3874: an invalid line field keeps the old value on the server, so nothing may be sent.
  const invalidField = useHasInvalidLineField()
  if (!visible.isDraft || !visible.isLatest || visible.orderClosed) return null
  const reason = invalidField ? t('estimateSend.blocked.invalidField') : null
  const reasonId = 'estimate-card-send-blocked-reason'
  return (
    <div className='flex min-w-0 max-w-full flex-col items-start gap-1'>
      <RegistryActionByIdButton
        definitions={actions}
        actionId={ENTITY_ACTION_IDS.workOrderSendEstimate}
        record={actionRecord}
        runContext={rowContext}
        access={access}
        size='sm'
        variant='outline'
        whenUnavailable='disable'
        disabled={busy || invalidField}
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        className={estimatePhoneButton}
        title={canSend ? undefined : t('estimateCard.sendDisabledTitle')}
      />
      <EstimateSendBlockedReason id={reasonId} reason={reason} onJump={focusInvalidLineField} />
    </div>
  )
}

function PreviewVersionButton({
  isDraft,
  isLatest,
  busy,
  actions,
  actionRecord,
  runContext,
  access,
}: {
  isDraft: boolean
  isLatest: boolean
  busy: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
}) {
  if (!isDraft || !isLatest) return null
  return (
    <RegistryActionByIdButton
      definitions={actions}
      actionId={ENTITY_ACTION_IDS.workOrderPreviewEstimate}
      record={actionRecord}
      runContext={runContext}
      access={access}
      size='sm'
      variant='outline'
      disabled={busy}
      className={estimatePhoneButton}
    />
  )
}

function DownloadVersionButton({
  isDownloading,
  isDownloadBusy,
  actions,
  actionRecord,
  runContext,
  access,
  onDownload,
}: {
  isDownloading: boolean
  isDownloadBusy: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
  onDownload: () => void
}) {
  const { t } = useTranslation('workshop')
  const rowContext = useMemo<WorkOrderEstimateActionContext>(
    () => ({
      ...runContext,
      page: { ...runContext.page, downloadEstimatePdf: onDownload },
    }),
    [onDownload, runContext],
  )
  return (
    <RegistryActionByIdButton
      definitions={actions}
      actionId={ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf}
      record={actionRecord}
      runContext={rowContext}
      access={access}
      size='sm'
      variant='outline'
      className={estimatePhoneButton}
      loading={isDownloading}
      disabled={isDownloadBusy}
      label={isDownloading ? t('estimateCard.pdfGenerating') : t('estimateCard.pdfDownload')}
    />
  )
}

const DECISION_ACTION_IDS = [
  ENTITY_ACTION_IDS.workOrderRecordEstimateDecision,
  ENTITY_ACTION_IDS.workOrderChangeEstimateDecision,
]

/** Opens the dialog that records, or changes, the customer's decision on a version. */
interface DecisionHandlers {
  record: (version: WorkshopEstimateVersionSummary) => void
  change: (version: WorkshopEstimateVersionSummary) => void
}

interface VersionRowProps {
  version: WorkshopEstimateVersionSummary
  isLatest: boolean
  liveDraftTotal: string | null
  canSend: boolean
  /** AUT-2023: a completed or invoiced order can no longer send its estimate, so the send button is not offered. */
  orderClosed: boolean
  busy: boolean
  isDownloading: boolean
  isDownloadBusy: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
  onSend: () => void
  decision: DecisionHandlers
  onDownload: () => void
}

/** The estimates list links to `#estimate-version-N`: that version scrolls into view and is marked. */
function useVersionAnchor(version: number) {
  const id = `estimate-version-${version}`
  const isLinkedTo = useLocation().hash === `#${id}`
  const ref = useRef<HTMLLIElement>(null)

  useEffect(() => {
    if (isLinkedTo) ref.current?.scrollIntoView?.({ block: 'center' })
  }, [isLinkedTo])

  const className = cn(
    'flex flex-wrap items-center justify-between gap-3 p-3',
    isLinkedTo && 'bg-accent/50 ring-2 ring-ring ring-inset',
  )
  return { id, ref, className }
}

export function VersionDetails({
  version,
  isRetryBusy,
  onRetry,
}: {
  version: WorkshopEstimateVersionSummary
  isRetryBusy?: boolean
  /** Omitted for members who only read estimates: they cannot generate the PDF again. */
  onRetry?: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className='min-w-0 space-y-1'>
      <div className='flex items-center gap-2'>
        <span className='text-sm font-medium'>{t('estimateCard.versionLabel', { version: version.version })}</span>
        <StatusBadge status={estimateStatusTone(version.status)} label={statusLabel(version.status, t)} />
      </div>
      <p className='text-xs text-muted-foreground'>{versionSubline(version, t)}</p>
      {version.approval && (
        <p className='text-xs text-muted-foreground' data-testid={`estimate-approval-${version.version}`}>
          {describeApproval(version.approval)}
          {version.approval.note ? t('estimateCard.approvalNote', { note: version.approval.note }) : ''}
        </p>
      )}
      <EstimateCustomerFeedback version={version} />
      <RevokedDecisions approvals={version.revoked_approvals} />
      {version.pdf_generation_error && (
        <div className='flex flex-wrap items-center gap-2'>
          <p className='text-xs text-destructive' role='alert'>{t('estimateCard.pdfGenerationFailed')}</p>
          {onRetry && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              className={estimatePhoneButton}
              disabled={isRetryBusy}
              onClick={onRetry}
            >
              {t('estimateCard.pdfRetry')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function VersionRow({
  version,
  isLatest,
  liveDraftTotal,
  canSend,
  orderClosed,
  busy,
  isDownloading,
  isDownloadBusy,
  actions,
  actionRecord,
  runContext,
  access,
  onSend,
  decision,
  onDownload,
}: VersionRowProps) {
  const isDraft = version.status === 'DRAFT'
  const { id: anchorId, ref: anchorRef, className: anchorClassName } = useVersionAnchor(version.version)
  const decisionContext = useMemo<WorkOrderEstimateActionContext>(
    () => ({
      ...runContext,
      page: {
        ...runContext.page,
        recordEstimateDecision: () => decision.record(version),
        changeEstimateDecision: () => decision.change(version),
      },
    }),
    [decision, runContext, version],
  )

  return (
    <li ref={anchorRef} id={anchorId} className={anchorClassName} data-testid={anchorId}>
      <VersionDetails version={version} isRetryBusy={isDownloadBusy} onRetry={onDownload} />

      <div className='flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:gap-4'>
        <VersionTotal version={version} liveDraftTotal={liveDraftTotal} />
        <SendVersionButton
          visible={{ isDraft, isLatest, orderClosed }}
          canSend={canSend}
          busy={busy}
          actions={actions}
          actionRecord={actionRecord}
          runContext={runContext}
          access={access}
          onSend={onSend}
        />
        <PreviewVersionButton
          isDraft={isDraft}
          isLatest={isLatest}
          busy={busy}
          actions={actions}
          actionRecord={actionRecord}
          runContext={runContext}
          access={access}
        />
        {isLatest &&
          DECISION_ACTION_IDS.map((actionId) => (
            <RegistryActionByIdButton
              key={actionId}
              definitions={actions}
              actionId={actionId}
              record={actionRecord}
              runContext={decisionContext}
              access={access}
              size='sm'
              variant='outline'
              showIcon={false}
              disabled={busy}
              className={estimatePhoneButton}
            />
          ))}
        <EstimateVersionDraftActions
          version={version}
          isLatest={isLatest}
          record={actionRecord}
          access={access}
          className={estimatePhoneButton}
        />
        {!isDraft && (
          <DownloadVersionButton
            isDownloading={isDownloading}
            isDownloadBusy={isDownloadBusy}
            actions={actions}
            actionRecord={actionRecord}
            runContext={runContext}
            access={access}
            onDownload={onDownload}
          />
        )}
      </div>
    </li>
  )
}

interface EstimateVersionsProps {
  /** Oldest first, as the backend returns them. The list shows the newest first. */
  versions: WorkshopEstimateVersionSummary[]
  latest: WorkshopEstimateVersionSummary | null
  liveDraftTotal: string | null
  canEdit: boolean
  orderStatus: string
  sendEnabled: boolean
  sendFeatureEnabled: boolean
  draftHasNoLines: boolean
  customerSendBlockerCount: number
  busy: boolean
  downloadingVersionId: string | null
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
  decision: DecisionHandlers
  onSend: (version: WorkshopEstimateVersionSummary) => void
  onDownload: (version: WorkshopEstimateVersionSummary) => void
}

/** A completed or invoiced order can no longer send its estimate. Other states keep their usual send rules. */
function isOrderClosedForEstimate(canEdit: boolean, orderStatus: string): boolean {
  return !canEdit && (orderStatus === 'COMPLETED' || orderStatus === 'INVOICED')
}

/** AUT-2023: an open estimate of a completed or invoiced order stays unsent; the card says why. */
function EstimateOrderClosedNote({
  latest,
  orderStatus,
  orderClosed,
}: {
  latest: WorkshopEstimateVersionSummary | null
  orderStatus: string
  orderClosed: boolean
}) {
  const { t } = useTranslation('workshop')
  if (!orderClosed || (latest?.status !== 'DRAFT' && latest?.status !== 'SENT')) return null
  const key = orderStatus === 'INVOICED' ? 'invoiced' : 'completed'
  return (
    <p className='text-sm text-muted-foreground' data-testid='estimate-order-closed-note'>
      {t(`estimateCard.orderClosedNote.${key}`)}
    </p>
  )
}

function EstimateSendAvailability({ enabled, blockerCount }: { enabled: boolean; blockerCount: number }) {
  const { t } = useTranslation('workshop')
  if (enabled) {
    if (blockerCount === 0) return null
    return (
      <p className='text-sm text-warning' data-testid='estimate-customer-send-blockers'>
        {t('estimateCard.sendBlocked', { count: blockerCount })}
      </p>
    )
  }
  return (
    <div className='flex items-center gap-1.5'>
      <p className='text-sm text-muted-foreground'>{t('estimateCard.sendDisabledLegal')}</p>
      <InfoHint label={t('estimateCard.sendDisabledLegalInfoAria')}>
          {t('estimateCard.sendDisabledLegalReason')}
        </InfoHint>
    </div>
  )
}

function canSendEstimate(flags: { canEdit: boolean; sendEnabled: boolean; draftHasNoLines: boolean; busy: boolean }): boolean {
  return flags.canEdit && flags.sendEnabled && !flags.draftHasNoLines && !flags.busy
}

function EstimateDraftSendNotices({
  latest,
  orderStatus,
  orderClosed,
  draftHasNoLines,
  sendFeatureEnabled,
  blockerCount,
}: {
  latest: WorkshopEstimateVersionSummary | null
  orderStatus: string
  orderClosed: boolean
  draftHasNoLines: boolean
  sendFeatureEnabled: boolean
  blockerCount: number
}) {
  const showSendNotices = latest?.status === 'DRAFT' && !orderClosed
  return (
    <>
      <EstimateOrderClosedNote latest={latest} orderStatus={orderStatus} orderClosed={orderClosed} />
      {showSendNotices && draftHasNoLines && <EstimateNoLinesHint />}
      {showSendNotices && <EstimateSendAvailability enabled={sendFeatureEnabled} blockerCount={blockerCount} />}
    </>
  )
}

function EstimateVersions({
  versions,
  latest,
  liveDraftTotal,
  canEdit,
  orderStatus,
  sendEnabled,
  sendFeatureEnabled,
  draftHasNoLines,
  customerSendBlockerCount,
  busy,
  downloadingVersionId,
  actions,
  actionRecord,
  runContext,
  access,
  decision,
  onSend,
  onDownload,
}: EstimateVersionsProps) {
  const newestFirst = [...versions].reverse()
  const orderClosed = isOrderClosedForEstimate(canEdit, orderStatus)
  const canSendLatest = canSendEstimate({ canEdit, sendEnabled, draftHasNoLines, busy })

  return (
    <>
      <EstimateDraftSendNotices
        latest={latest}
        orderStatus={orderStatus}
        orderClosed={orderClosed}
        draftHasNoLines={draftHasNoLines}
        sendFeatureEnabled={sendFeatureEnabled}
        blockerCount={customerSendBlockerCount}
      />

      {newestFirst.length > 0 && (
        <ul className='divide-y rounded-md border'>
          {newestFirst.map((version) => (
            <VersionRow
              key={version.id}
              version={version}
              isLatest={version.id === latest?.id}
              liveDraftTotal={liveDraftTotal}
              canSend={canSendLatest && version.id === latest?.id}
              orderClosed={orderClosed}
              busy={busy}
              decision={decision}
              isDownloading={downloadingVersionId === version.id}
              isDownloadBusy={downloadingVersionId !== null}
              actions={actions}
              actionRecord={actionRecord}
              runContext={runContext}
              access={access}
              onSend={() => onSend(version)}
              onDownload={() => onDownload(version)}
            />
          ))}
        </ul>
      )}
    </>
  )
}

function useEstimateCardActionBinding({
  orderId,
  vehicleId,
  orderStatus,
  isLocked,
  estimate,
  latest,
  draftHasNoLines,
  draftLoading,
  isLoading,
  t,
  onCreate,
  onRevise,
  onNotifyOverrun,
  onReviseAndSend,
  onOpenSend,
  onOpenDecision,
  onOpenChange,
  onPreview,
  onDownload,
}: {
  orderId: string
  vehicleId: string | null
  orderStatus: string
  isLocked: boolean
  estimate: WorkshopEstimate | null
  latest: WorkshopEstimateVersionSummary | null
  draftHasNoLines: boolean
  draftLoading: boolean
  isLoading: boolean
  t: TFunction<'workshop'>
  onCreate: () => void
  onRevise: () => void
  onNotifyOverrun: () => void
  onReviseAndSend: () => void
  onOpenSend: (version: WorkshopEstimateVersionSummary) => void
  onOpenDecision: (version: WorkshopEstimateVersionSummary) => void
  onOpenChange: (version: WorkshopEstimateVersionSummary) => void
  onPreview: (version: WorkshopEstimateVersionSummary) => void
  onDownload: (version: WorkshopEstimateVersionSummary) => void
}) {
  const access = useAccess()
  const navigate = useNavigate()
  const actions = useMemo(
    () => createWorkOrderEstimateActions(t).filter((action) => action.id !== ENTITY_ACTION_IDS.workOrderResumeWaitingTasks),
    [t],
  )
  const actionRecord = useMemo<WorkOrderEstimateActionRecord>(
    () => ({ orderId, orderStatus, isLocked, estimate, waitingCustomerTaskCount: 0, vehicleId, draftHasNoLines }),
    [draftHasNoLines, estimate, isLocked, orderId, orderStatus, vehicleId],
  )
  const runContext = useMemo<WorkOrderEstimateActionContext>(
    () => ({
      navigate,
      page: {
        createEstimate: onCreate,
        reviseEstimate: onRevise,
        notifyEstimateOverrun: onNotifyOverrun,
        reviseAndSendEstimate: onReviseAndSend,
        sendEstimate: () => {
          if (latest?.status === 'DRAFT') onOpenSend(latest)
        },
        recordEstimateDecision: () => {
          if (latest?.status === 'SENT') onOpenDecision(latest)
        },
        changeEstimateDecision: () => {
          if (latest?.approval) onOpenChange(latest)
        },
        previewEstimate: () => {
          if (latest?.status === 'DRAFT') onPreview(latest)
        },
        downloadEstimatePdf: () => {
          const downloadable = latestDownloadableEstimateVersion(estimate)
          if (downloadable) onDownload(downloadable)
        },
      },
    }),
    [estimate, latest, navigate, onCreate, onDownload, onNotifyOverrun, onOpenChange, onOpenDecision, onOpenSend, onPreview, onRevise, onReviseAndSend],
  )
  useRegistryActionParam(actions, isLoading || draftLoading ? null : actionRecord, runContext, access)
  return { access, actions, actionRecord, runContext }
}

function useEstimatePdfDownload(estimate: WorkshopEstimate | null, t: TFunction<'workshop'>) {
  const pdfDownload = usePdfDownload({
    messages: {
      success: t('estimateCard.toast.pdfDownloaded'),
      errorFallback: t('estimateCard.toast.pdfFailed'),
    },
  })

  const queryClient = useQueryClient()
  const [downloadingVersionId, setDownloadingVersionId] = useState<string | null>(null)

  const handleDownload = useCallback(async (version: WorkshopEstimateVersionSummary) => {
    if (!estimate || version.status === 'DRAFT') return
    setDownloadingVersionId(version.id)
    try {
      await pdfDownload.download({
        postUrl: workshopEstimatePdfPath(version.id),
        getUrl: workshopEstimatePdfPath(version.id),
        filename: workshopEstimatePdfFilename(estimate.estimate_number, version.version),
        checkGenerationFailed: () => fetchWorkshopEstimatePdfError(version.id),
      })
    } finally {
      setDownloadingVersionId(null)
      // The render clears or sets pdf_generation_error: refetch so the error line matches.
      void queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.all })
    }
  }, [estimate, pdfDownload, queryClient])

  const onDownloadSync = useCallback((version: WorkshopEstimateVersionSummary) => void handleDownload(version), [handleDownload])
  return { downloadingVersionId, onDownloadSync }
}

function useEstimateDraftActions(
  orderId: string,
  t: TFunction<'workshop'>,
  setSendTarget: (version: WorkshopEstimateVersionSummary) => void,
  customer: EstimateSendCustomer | null,
  latest: WorkshopEstimateVersionSummary | null,
) {
  const createEstimate = useCreateWorkshopEstimate()
  const reviseEstimate = useReviseWorkshopEstimate()
  const block = customerBlockOf(customer)
  const blockedForOrders = block.blockLevel === 'ALL'
  const override = useCustomerBlockOverrideDraft()

  const handleCreate = useCallback(async () => {
    if (override.blocksSubmit(blockedForOrders)) return
    const payload = override.payloadFor(blockedForOrders)
    try {
      await createEstimate.mutateAsync(payload ? { orderId, ...payload } : orderId)
      toast.success(t('estimateCard.toast.created'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('estimateCard.toast.createFailed')))
    }
  }, [blockedForOrders, createEstimate, orderId, override, t])

  const handleRevise = useCallback(async () => {
    try {
      await reviseEstimate.mutateAsync(orderId)
      toast.success(t('estimateCard.toast.revised'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('estimateCard.toast.reviseFailed')))
    }
  }, [orderId, reviseEstimate, t])

  /** Opens the send dialog for the next version without creating it; cancelling leaves no draft behind. */
  const handleReviseAndSend = useCallback(() => {
    if (!latest) return
    setSendTarget({ ...latest, id: PENDING_REVISION_ID, version: latest.version + 1, status: 'DRAFT' })
  }, [latest, setSendTarget])
  const createRevision = useCallback(() => reviseEstimate.mutateAsync(orderId), [orderId, reviseEstimate])

  const onCreateSync = useCallback(() => void handleCreate(), [handleCreate])
  const onReviseSync = useCallback(() => void handleRevise(), [handleRevise])

  return {
    isDraftPending: createEstimate.isPending || reviseEstimate.isPending,
    onCreateSync,
    onReviseSync,
    onReviseAndSendSync: handleReviseAndSend,
    createRevision,
    blockedForOrders,
    block,
    override,
    createBlocked: override.blocksSubmit(blockedForOrders),
  }
}

function announceSend(t: TFunction<'workshop'>, version: number, channel: EstimateSendChannel, alreadySent: boolean) {
  if (alreadySent) {
    toast.info(t('estimateCard.toast.alreadySent', { version }))
    return
  }
  const key = {
    AUTOSIGN: 'estimateCard.toast.sentWithSignature',
    EMAIL: 'estimateCard.toast.sentWithEmail',
    IN_PERSON: 'estimateCard.toast.sent',
  } as const
  toast.success(t(key[channel], { version }))
}

function useEstimateCardHandlers({
  orderId,
  estimate,
  t,
  customer,
  latest,
}: {
  orderId: string
  estimate: WorkshopEstimate | null
  t: TFunction<'workshop'>
  customer: EstimateSendCustomer | null
  latest: WorkshopEstimateVersionSummary | null
}) {
  const sendVersion = useSendWorkshopEstimateVersion()
  const { downloadingVersionId, onDownloadSync } = useEstimatePdfDownload(estimate, t)
  const [sendTarget, setSendTarget] = useState<WorkshopEstimateVersionSummary | null>(null)
  const [decisionTarget, setDecisionTarget] = useState<WorkshopEstimateVersionSummary | null>(null)
  const [changeTarget, setChangeTarget] = useState<WorkshopEstimateVersionSummary | null>(null)
  const [previewTarget, setPreviewTarget] = useState<WorkshopEstimateVersionSummary | null>(null)
  const [noticeOpen, setNoticeOpen] = useState(false)
  const recordDecision = useRecordWorkshopEstimateDecision()
  const recordNotice = useRecordWorkshopOverrunNotice()

  const draftActions = useEstimateDraftActions(orderId, t, setSendTarget, customer, latest)
  /** The revision created by a confirmed send, so a retry after a failed send does not create another one. */
  const createdRevision = useRef<WorkshopEstimateVersionSummary | null>(null)
  const busy = draftActions.isDraftPending || sendVersion.isPending

  const handleRecordDecision = async (body: RecordWorkshopEstimateDecisionBody) => {
    if (!decisionTarget) return
    await recordDecision.mutateAsync({ orderId, versionId: decisionTarget.id, body })
    setDecisionTarget(null)
    toast.success(t('estimateCard.toast.decisionRecorded', { version: decisionTarget.version }))
  }

  const handleRecordNotice = async (body: RecordWorkshopOverrunNoticeBody) => {
    await recordNotice.mutateAsync({ orderId, body })
    setNoticeOpen(false)
    toast.success(t('estimateCard.toast.noticeRecorded'))
  }

  const handleSend = async (
    version: WorkshopEstimateVersionSummary,
    channel: EstimateSendChannel,
    signature?: SignatureInput,
    intakeChannel?: IntakeChannel,
  ) => {
    const notifyCustomerByEmail = channel === 'EMAIL'
    if (version.id === PENDING_REVISION_ID && !createdRevision.current) {
      createdRevision.current = await draftActions.createRevision()
    }
    const target = version.id === PENDING_REVISION_ID ? createdRevision.current : version
    if (!target) return
    const expectedTotalGross = estimate?.live_total_gross
    const alreadySent = await sendVersion
      .mutateAsync({ orderId, versionId: target.id, notifyCustomerByEmail, signature, expectedTotalGross, intakeChannel })
      .then(() => false)
      .catch((error: unknown) => assertSentDespite(error, orderId, target.id))
    createdRevision.current = null
    setSendTarget(null)
    announceSend(t, version.version, channel, alreadySent)
    // Counter hand-over: the version is frozen now, so the PDF opens in the same step.
    if (channel === 'IN_PERSON') onDownloadSync({ ...target, status: 'SENT' })
  }

  const onNotifySync = useCallback(() => setNoticeOpen(true), [])

  return {
    busy,
    downloadingVersionId,
    sendTarget,
    setSendTarget,
    decisionTarget,
    setDecisionTarget,
    changeTarget,
    setChangeTarget,
    previewTarget,
    setPreviewTarget,
    noticeOpen,
    setNoticeOpen,
    isSending: sendVersion.isPending,
    handleRecordDecision,
    handleRecordNotice,
    handleSend,
    onCreateSync: draftActions.onCreateSync,
    createBlocked: draftActions.createBlocked,
    blockedForOrders: draftActions.blockedForOrders,
    block: draftActions.block,
    override: draftActions.override,
    onReviseSync: draftActions.onReviseSync,
    onNotifySync,
    onReviseAndSendSync: draftActions.onReviseAndSendSync,
    onDownloadSync,
  }
}

/**
 * Advisor card for the Kostenvoranschlag on a workshop order. The page renders it
 * only for OWNER, ADMIN and SALES. The backend enforces the same roles, the open-order
 * rule and the send flag; this card mirrors them so the advisor sees the right controls.
 */
export function WorkshopEstimateCard({
  orderId,
  orderStatus,
  isLocked,
  orderRevision,
  customer = null,
  vehicleId = null,
}: WorkshopEstimateCardProps) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const lastOrderRevision = useRef(orderRevision)
  useEffect(() => {
    if (lastOrderRevision.current === orderRevision) return
    lastOrderRevision.current = orderRevision
    void queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.all })
  }, [orderRevision, queryClient])

  const estimateQuery = useWorkshopOrderEstimate(orderId)
  const estimate = estimateQuery.data ?? null
  const {
    latest,
    canEdit,
    sendEnabled,
    sendFeatureEnabled,
    customerSendBlockers,
  } = estimateControls(
    estimate,
    orderStatus,
    isLocked,
  )
  const { total: liveDraftTotal, hasNoLines: draftHasNoLines, isLoading: draftLoading } = useLiveDraft(latest)
  const overrun = overrunOf(estimate)
  const {
    busy,
    downloadingVersionId,
    sendTarget,
    setSendTarget,
    decisionTarget,
    setDecisionTarget,
    changeTarget,
    setChangeTarget,
    previewTarget,
    setPreviewTarget,
    noticeOpen,
    setNoticeOpen,
    isSending,
    handleRecordDecision,
    handleRecordNotice,
    handleSend,
    onCreateSync,
    createBlocked,
    blockedForOrders,
    block,
    override,
    onReviseSync,
    onNotifySync,
    onReviseAndSendSync,
    onDownloadSync,
  } = useEstimateCardHandlers({ orderId, estimate, t, customer, latest })

  const { access, actions: estimateActions, actionRecord, runContext } = useEstimateCardActionBinding({
    orderId,
    vehicleId,
    orderStatus,
    isLocked,
    estimate,
    latest,
    draftHasNoLines,
    isLoading: estimateQuery.isLoading,
    draftLoading,
    t,
    onCreate: onCreateSync,
    onRevise: onReviseSync,
    onNotifyOverrun: onNotifySync,
    onReviseAndSend: onReviseAndSendSync,
    onOpenSend: setSendTarget,
    onOpenDecision: setDecisionTarget,
    onOpenChange: setChangeTarget,
    onPreview: setPreviewTarget,
    onDownload: onDownloadSync,
  })

  return (
    <Card className='min-w-0 max-w-full'>
      <EstimateHeader
        estimate={estimate}
        latest={latest}
        busy={busy}
        actions={estimateActions}
        actionRecord={actionRecord}
        runContext={runContext}
        access={access}
        createDisabled={createBlocked}
      />

      <CardContent className='space-y-4'>
        {blockedForOrders && estimate === null ? (
          <CustomerBlockOverrideControl
            idPrefix='estimate-create'
            blockLevel={block.blockLevel}
            blockReason={block.blockReason}
            isOwner={override.isOwner}
            overrideEnabled={override.overrideEnabled}
            onOverrideEnabledChange={override.setOverrideEnabled}
            overrideReason={override.overrideReason}
            onOverrideReasonChange={override.setOverrideReason}
          />
        ) : null}
        <EstimateLoadState
          isLoading={estimateQuery.isLoading}
          isError={estimateQuery.isError}
          error={estimateQuery.error}
          hasEstimate={estimate !== null}
          canEdit={canEdit}
          orderStatus={orderStatus}
        />

        <EstimateCostFrame estimate={estimate} />
        <ApprovalLimitLine orderStatus={orderStatus} />

        <EstimateOverrunBanner
          overrun={overrun}
          pendingVersion={pendingVersionCoveringOverrun(estimate)}
          busy={busy}
          actions={estimateActions}
          actionRecord={actionRecord}
          runContext={runContext}
          access={access}
        />

        <EstimateSentChangeNotice
          estimate={estimate}
          busy={busy}
          actions={estimateActions}
          actionRecord={actionRecord}
          runContext={runContext}
          access={access}
        />

        <EstimateVersions
          versions={estimate?.versions ?? []}
          latest={latest}
          liveDraftTotal={liveDraftTotal}
          canEdit={canEdit}
          orderStatus={orderStatus}
          sendEnabled={sendEnabled}
          sendFeatureEnabled={sendFeatureEnabled}
          draftHasNoLines={draftHasNoLines}
          customerSendBlockerCount={customerSendBlockers.length}
          busy={busy}
          downloadingVersionId={downloadingVersionId}
          actions={estimateActions}
          actionRecord={actionRecord}
          runContext={runContext}
          access={access}
          decision={{ record: setDecisionTarget, change: setChangeTarget }}
          onSend={setSendTarget}
          onDownload={onDownloadSync}
        />
        <EstimateSignatureSection orderId={orderId} orderStatus={orderStatus} isLocked={isLocked} estimate={estimate} />
        <EstimateNextSteps
          status={latest?.status}
          canEdit={canEdit}
          actions={estimateActions}
          actionRecord={actionRecord}
          runContext={runContext}
          access={access}
        />
      </CardContent>

      <RecordEstimateDecisionDialog
        version={currentVersionOf(estimate, decisionTarget)}
        onSubmit={handleRecordDecision}
        onClose={() => setDecisionTarget(null)}
      />

      <ChangeEstimateDecisionDialog orderId={orderId} version={changeTarget} onClose={() => setChangeTarget(null)} />

      <EstimatePreviewDialog version={previewTarget} onClose={() => setPreviewTarget(null)} />

      <RecordOverrunNoticeDialog
        warning={noticeOpen ? overrun : null}
        onSubmit={handleRecordNotice}
        onClose={() => setNoticeOpen(false)}
      />

      <EstimateSendDialog
        version={sendTarget}
        customer={customer}
        workshopOrderId={orderId}
        isSending={isSending}
        totalGross={estimate?.live_total_gross}
        totalRefreshing={estimateQuery.isFetching}
        intakeQuestionRequired={estimate?.intake_question_required}
        remoteLinkBlocked={estimate?.remote_link_blocked}
        onSend={handleSend}
        onClose={() => setSendTarget(null)}
      />
    </Card>
  )
}
