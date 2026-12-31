import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  ApproveProposalButton,
  CompleteProposalButton,
  RejectProposalButton,
} from './ApprovalsTab.decisionButtons'
import { ManualTargetLink } from './ApprovalsTab.manualActions'
import { isManuallyCompleted } from '../proposal-manual'
import { cn } from '@/lib/utils'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { AgentProposal } from '@/api/agent-proposals'
import { formatDateTime } from '@/lib/format'
import { resolveActionLabel } from '../agent-action-label'
import { resolveDecidedByLabel, resolveProposalAgentName } from '../agent-labels'
import {
  formatDetailSupervisionChangeLabel,
  parseWouldChangeFromPreview,
  type ProposalWouldChange,
} from '../agent-proposal-change-preview'
import { resolveProposalAmountTaxBasis } from '../agent-proposal-tax-basis'
import {
  formatSupervisionChangeLabel,
  supervisionChangesForProposal,
} from './ApprovalsTab.customerChangePreview'
import { isApprovalBlocked, isOtherSiteProposal, isRoleBlockedProposal } from '../proposal-groups'
import { isLockedOrderProposal, storedReason, useReasonLocalizer } from '../proposal-reason'
import { RecordLink, resolveRecordPath } from './ApprovalsTab.recordLink'
import {
  ProposedLinesTable,
  useFormatMoneyWithTaxBasis,
  useProposedLineTitle,
} from './ApprovalsTab.proposedLines'
import { SwitchSiteButton } from './ApprovalsTab.switchSite'
import { ProposalSubjectSummary } from './ApprovalsTab.subjectSummary'
import { ProposalDuplicateHint } from './ApprovalsTab.duplicateHint'
import { DuplicateLineHint, ProposalEstimateImpact } from './ApprovalsTab.orderImpact'
import { buildProposalSubject, type ProposalSubject } from '../agent-proposal-subject'
import { MechanicFindingEvidence, isMechanicFindingAction } from './ApprovalsTab.mechanicFinding'
import { ExpiryInfo, ResubmitProposalAction, ResubmittedState } from './ApprovalsTab.expiry'
import { isResubmittable } from '../proposal-expiry'
import { ProposalWarnings } from './ApprovalsTab.warnings'

type Payload = Record<string, unknown>

const isWorkshopOrderLineAction = (actionType: string) =>
  actionType === 'workshop_order.add_line' ||
  actionType === 'workshop_order.propose_line'

function resolveTarget(proposal: AgentProposal, payload: Payload) {
  const summary = proposal.effective_summary
  return {
    entityType:
      summary?.target_type ??
      (typeof payload.entity_type === 'string' ? payload.entity_type : undefined),
    entityId:
      summary?.target_id ??
      (typeof payload.entity_id === 'string' ? payload.entity_id : undefined),
  }
}

export const resolveAmountEur = (proposal: AgentProposal, payload: Payload) =>
  proposal.effective_summary?.amount_eur ??
  (typeof payload.amount_cents === 'number' ? payload.amount_cents / 100 : undefined)

function TargetLabel({
  proposal,
  payload,
}: {
  proposal: AgentProposal
  payload: Payload
}) {
  const { t } = useTranslation('agent')
  const { entityType, entityId } = resolveTarget(proposal, payload)
  if (!entityType) return null
  const label = t(`changePreview.entities.${entityType}`, {
    defaultValue: t('approvals.targetUnknown'),
  })
  const recordPath = resolveRecordPath(entityType, entityId)
  return (
    <span>
      {t('approvals.target')}:{' '}
      <strong className="text-foreground">
        {recordPath ? (
          <RecordLink to={recordPath} testId={`target-link-${proposal.id}`}>
            {label}
          </RecordLink>
        ) : (
          label
        )}
      </strong>
    </span>
  )
}

const joinVehicleLabel = (summary: AgentProposal['workshop_order_summary']) =>
  [summary?.vehicle_description, summary?.vehicle_registration]
    .filter(Boolean)
    .join(' · ') || null

/** A "Label: value" meta entry, or the plain fallback text when there is no value. */
function MetaField({
  label,
  value,
  missing,
  href,
  testId,
}: {
  label: string
  value: string | null
  missing: string
  href?: string | null
  testId?: string
}) {
  return (
    <span>
      {value !== null ? (
        <>
          {label}:{' '}
          <strong className="text-foreground">
            {href && testId ? (
              <RecordLink to={href} testId={testId}>
                {value}
              </RecordLink>
            ) : (
              value
            )}
          </strong>
        </>
      ) : (
        missing
      )}
    </span>
  )
}

export function OrderContext({
  summary,
}: {
  summary: AgentProposal['workshop_order_summary']
}) {
  const { t } = useTranslation('agent')
  const orderSummary = summary ?? null
  const orderId = orderSummary?.id

  return (
    <>
      <MetaField
        label={t('approvals.orderNumber')}
        value={orderSummary?.order_number || null}
        href={resolveRecordPath('WorkshopOrder', orderId)}
        testId={`order-link-${orderId}`}
        missing={t('approvals.orderNumberMissing')}
      />
      <MetaField
        label={t('approvals.customer')}
        value={
          orderSummary
            ? (orderSummary.customer_name ?? t('approvals.dealerStock'))
            : null
        }
        href={resolveRecordPath('Customer', orderSummary?.customer_id)}
        testId={`customer-link-${orderId}`}
        missing={t('approvals.customerMissing')}
      />
      <MetaField
        label={t('approvals.vehicle')}
        value={joinVehicleLabel(orderSummary)}
        href={resolveRecordPath('Vehicle', orderSummary?.vehicle_id)}
        testId={`vehicle-link-${orderId}`}
        missing={t('approvals.vehicleMissing')}
      />
      {orderSummary && !orderSummary.in_active_site && orderSummary.site_name ? (
        <MetaField
          label={t('approvals.site')}
          value={orderSummary.site_name}
          missing=""
          testId={`site-${orderId}`}
        />
      ) : null}
    </>
  )
}

/** Cards in an order group name their line; other cards get the plain-language action title. */
function ProposalTitle({
  proposal,
  payload,
  inGroup,
}: {
  proposal: AgentProposal
  payload: Payload
  inGroup: boolean
}) {
  const { t } = useTranslation('agent')
  const lineTitle = useProposedLineTitle()
  if (inGroup) return <>{lineTitle(payload)}</>
  return (
    <>
      {resolveActionLabel(t, proposal.action_type, proposal.workshop_order_summary?.order_number)}
    </>
  )
}

function ProposalTarget({
  proposal,
  payload,
  isWorkshopOrderLine,
}: {
  proposal: AgentProposal
  payload: Payload
  isWorkshopOrderLine: boolean
}) {
  // The subject block names the record itself; a generic "Target: Customer" would repeat it.
  if (proposal.subject_context && !isWorkshopOrderLine && !proposal.workshop_order_summary) return null
  return isWorkshopOrderLine || proposal.workshop_order_summary ? (
    <OrderContext summary={proposal.workshop_order_summary} />
  ) : (
    <TargetLabel proposal={proposal} payload={payload} />
  )
}

/** Who decided; a manual completion also says when. */
function DecidedBy({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  if (!proposal.decided_by) return null
  const name = resolveDecidedByLabel(
    { name: proposal.decided_by_name, email: proposal.decided_by_email },
    t('common.unknownUser'),
  )
  if (isManuallyCompleted(proposal) && proposal.decided_at) {
    return (
      <strong className="text-foreground" data-testid={`completed-by-${proposal.id}`}>
        {t('approvals.completedBy', { name, date: formatDateTime(proposal.decided_at) })}
      </strong>
    )
  }
  return (
    <span data-testid={`decided-by-${proposal.id}`}>
      {t('approvals.decidedBy')}:{' '}
      <strong className="text-foreground">{name}</strong>
    </span>
  )
}

/** An accepted finding is "Übernommen", not "Ausgeführt": the repair itself is not done yet (AUT-4825). */
function ProposalStatusBadge({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const accepted = proposal.status === 'APPROVED' || proposal.status === 'EXECUTED'
  if (!accepted || !isMechanicFindingAction(proposal.action_type)) return <StatusBadge status={proposal.status} />
  return <StatusBadge status="ACCEPTED" label={t('approvals.finding.accepted')} />
}

function ProposalSummary({
  proposal,
  payload,
  isWorkshopOrderLine,
  inGroup,
}: {
  proposal: AgentProposal
  payload: Payload
  isWorkshopOrderLine: boolean
  inGroup: boolean
}) {
  const { t } = useTranslation('agent')

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="text-sm font-semibold text-foreground"
          data-testid={`proposal-title-${proposal.id}`}
        >
          <ProposalTitle proposal={proposal} payload={payload} inGroup={inGroup} />
        </span>
        <StatusBadge status={proposal.tier} />
        <ProposalStatusBadge proposal={proposal} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {t('approvals.agent')}:{' '}
          <strong className="text-foreground">
            {resolveProposalAgentName(proposal.created_by_agent, payload)}
          </strong>
        </span>
        <DecidedBy proposal={proposal} />
        {proposal.status === 'REJECTED' && proposal.reason ? (
          <span className="line-clamp-2 break-words" data-testid={`rejection-reason-${proposal.id}`}>
            {t('approvals.history.rejectionReason')}:{' '}
            <strong className="text-foreground">{proposal.reason}</strong>
          </span>
        ) : null}
        {inGroup ? null : (
          <ProposalTarget proposal={proposal} payload={payload} isWorkshopOrderLine={isWorkshopOrderLine} />
        )}
        <span>
          <Clock className="inline mr-1 h-3 w-3" aria-hidden="true" />
          {formatDateTime(proposal.created_at)}
        </span>
        <ExpiryInfo proposal={proposal} />
      </div>
    </div>
  )
}

/** Why a pending proposal cannot be approved here: order of another site or order no longer editable. */
function ApprovalBlockHint({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const hint = isRoleBlockedProposal(proposal)
    ? { id: 'role-blocked-hint', text: t('approvals.roleBlockedHint') }
    : isLockedOrderProposal(proposal)
    ? { id: 'locked-hint', text: t('approvals.lockedHint') }
    : isOtherSiteProposal(proposal)
      ? {
          id: 'other-site-hint',
          text: t('approvals.otherSiteHint', { site: proposal.workshop_order_summary?.site_name ?? '' }),
        }
      : null
  if (!hint) return null
  return (
    <span className="basis-full text-xs text-muted-foreground" data-testid={`${hint.id}-${proposal.id}`}>
      {hint.text}
    </span>
  )
}

type ProposalActionsProps = {
  proposal: AgentProposal
  isActionPending: boolean
  onApprove: (proposal: AgentProposal) => void
  onReject: (proposal: AgentProposal) => void
  onComplete: (proposal: AgentProposal) => void
}

/** CRITICAL SAFETY GUARD: a manual-only (HUMAN_ONLY) proposal NEVER gets an Approve button. */
function ManualDecisionActions({
  proposal,
  isActionPending,
  onComplete,
}: Pick<ProposalActionsProps, 'proposal' | 'isActionPending' | 'onComplete'>) {
  return (
    <>
      <ManualTargetLink proposal={proposal} />
      <CompleteProposalButton
        proposal={proposal}
        disabled={isActionPending}
        onDecide={onComplete}
        className="pointer-coarse:min-h-11 max-sm:min-h-11"
      />
    </>
  )
}

function ApprovalDecisionActions({
  proposal,
  isActionPending,
  onApprove,
}: Pick<ProposalActionsProps, 'proposal' | 'isActionPending' | 'onApprove'>) {
  return (
    <>
      <ApproveProposalButton
        proposal={proposal}
        pending={isActionPending}
        disabled={isActionPending || isApprovalBlocked(proposal)}
        onDecide={onApprove}
        className="bg-success hover:bg-success/90 text-primary-foreground pointer-coarse:min-h-11"
      />
      <ApprovalBlockHint proposal={proposal} />
      {isOtherSiteProposal(proposal) ? (
        <SwitchSiteButton
          siteId={proposal.workshop_order_summary?.site_id}
          siteName={proposal.workshop_order_summary?.site_name}
          proposalId={proposal.id}
        />
      ) : null}
    </>
  )
}

function SettledState({ proposal }: { proposal: AgentProposal }) {
  if (proposal.resubmitted_as) return <ResubmittedState proposal={proposal} />
  return isResubmittable(proposal) ? <ResubmitProposalAction proposal={proposal} /> : null
}

function ProposalActions({
  proposal,
  isActionPending,
  onApprove,
  onReject,
  onComplete,
}: ProposalActionsProps) {
  // A settled card has no decision left; only an expired one can be submitted again, once.
  if (proposal.status !== 'PENDING') return <SettledState proposal={proposal} />

  return (
    <div className="flex flex-wrap items-center gap-2">
      {proposal.tier === 'HUMAN_ONLY' ? (
        <ManualDecisionActions proposal={proposal} isActionPending={isActionPending} onComplete={onComplete} />
      ) : (
        <ApprovalDecisionActions proposal={proposal} isActionPending={isActionPending} onApprove={onApprove} />
      )}
      <RejectProposalButton
        proposal={proposal}
        disabled={isActionPending}
        onDecide={onReject}
        className="text-destructive hover:text-destructive/80 hover:bg-destructive/10 border-destructive/30 pointer-coarse:min-h-11"
      />
    </div>
  )
}

function ChangePreview({
  proposal,
  changes,
}: {
  proposal: AgentProposal
  changes: ProposalWouldChange[]
}) {
  const { t } = useTranslation('agent')
  const labels = [
    ...new Set(changes.map((change) => formatSupervisionChangeLabel(proposal.action_type, change))),
  ]
  if (labels.length === 0) return null
  return (
    <div className="space-y-1.5" data-testid={`change-preview-${proposal.id}`}>
      <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
        {t('approvals.changePreview')}
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-sm text-foreground">
        {labels.map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
    </div>
  )
}

function ProposalFooter({
  proposal,
  payload,
  isExpanded,
  onExpandedChange,
  showAmount,
}: {
  proposal: AgentProposal
  payload: Payload
  isExpanded: boolean
  onExpandedChange: (id: string | null) => void
  /** False for grouped line cards: their title already carries the amount. */
  showAmount: boolean
}) {
  const { t } = useTranslation('agent')
  const formatMoney = useFormatMoneyWithTaxBasis()
  const amountEur = showAmount ? resolveAmountEur(proposal, payload) : undefined

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
      <div className="flex items-center gap-4">
        {amountEur != null && (
          <span
            className="font-semibold text-foreground"
            data-testid={`proposal-amount-${proposal.id}`}
          >
            {t('approvals.amount')}:{' '}
            <span className="font-mono text-success">
              {formatMoney(amountEur, resolveProposalAmountTaxBasis(proposal))}
            </span>
          </span>
        )}
      </div>

      {/* Expand toggle */}
      <Button
        data-action-exempt="ui-state"
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onExpandedChange(isExpanded ? null : proposal.id)}
        className="h-7 text-xs text-muted-foreground"
        data-testid={`toggle-preview-${proposal.id}`}
      >
        {isExpanded ? (
          <>
            <ChevronUp className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            {t('approvals.hidePreview')}
          </>
        ) : (
          <>
            <ChevronDown className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            {t('approvals.showPreview')}
          </>
        )}
      </Button>
    </div>
  )
}

function CopyIdButton({ value, testId }: { value: string; testId: string }) {
  const { t } = useTranslation('agent')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(t('approvals.copied'))
    } catch {
      toast.error(t('approvals.copyFailed'))
    }
  }
  return (
    <button
      type="button"
      className="inline-flex h-11 w-11 items-center justify-center rounded-md text-background/80 hover:text-background sm:h-7 sm:w-7"
      aria-label={t('approvals.copyId')}
      data-testid={testId}
      onClick={() => void copy()}
    >
      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )
}

function TechnicalIds({
  proposal,
  onSelectTraceId,
}: {
  proposal: AgentProposal
  onSelectTraceId?: (traceId: string) => void
}) {
  const { t } = useTranslation('agent')
  const label = 'mb-1 text-xs font-bold uppercase tracking-wider text-muted-foreground'
  return (
    <>
      <div>
        <div className={label}>{t('approvals.actionType')}:</div>
        <div data-testid={`action-type-${proposal.id}`}>{proposal.action_type}</div>
      </div>
      <div data-testid={`proposal-id-${proposal.id}`}>
        <div className={label}>{t('approvals.proposalId')}:</div>
        <div className="flex items-center gap-1 break-all">
          <span>{proposal.id}</span>
          <CopyIdButton value={proposal.id} testId={`copy-proposal-id-${proposal.id}`} />
        </div>
      </div>
      {proposal.trace_id && onSelectTraceId ? (
        <div>
          <div className={label}>{t('approvals.traceId')}:</div>
          <div className="flex items-center gap-1 break-all">
            <button
              type="button"
              onClick={() => onSelectTraceId(proposal.trace_id)}
              className="inline-flex min-h-11 items-center gap-1 text-left text-info hover:text-info/80 hover:underline sm:min-h-0"
              data-testid={`trace-btn-${proposal.id}`}
            >
              <span>{proposal.trace_id}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
            <CopyIdButton value={proposal.trace_id} testId={`copy-trace-id-${proposal.id}`} />
          </div>
        </div>
      ) : null}
    </>
  )
}

function ProposalDetailsPanel({
  proposal,
  isWorkshopOrderLine,
  onSelectTraceId,
}: {
  proposal: AgentProposal
  isWorkshopOrderLine: boolean
  onSelectTraceId?: (traceId: string) => void
}) {
  const { t } = useTranslation('agent')
  const workshopOrderId = isWorkshopOrderLine
    ? (proposal.effective_summary?.target_id ?? null)
    : null
  const wouldChange = parseWouldChangeFromPreview(proposal.preview_json)

  return (
    <div
      className="rounded-md border border-border bg-foreground p-4 text-xs font-mono text-background overflow-x-auto space-y-2"
      data-testid={`preview-panel-${proposal.id}`}
    >
      <TechnicalIds proposal={proposal} onSelectTraceId={onSelectTraceId} />
      {proposal.decided_by ? (
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
            {t('approvals.decidedById')}:
          </div>
          <div>{proposal.decided_by}</div>
        </div>
      ) : null}
      {workshopOrderId ? (
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
            {t('approvals.workshopOrderId')}:
          </div>
          <div>{workshopOrderId}</div>
        </div>
      ) : null}
      {wouldChange.length > 0 ? (
        <div data-testid={`change-preview-details-${proposal.id}`}>
          <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
            {t('approvals.allChangesPreview')}:
          </div>
          <ul className="mb-3 list-disc space-y-0.5 pl-4 text-background/80">
            {wouldChange.map((change, index) => (
              <li key={`detail-${change.entity}-${change.op}-${change.id}-${index}`}>
                {formatDetailSupervisionChangeLabel(change)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {proposal.preview_json && !isMechanicFindingAction(proposal.action_type) ? (
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
            {t('approvals.previewDiff')}:
          </div>
          <pre>{JSON.stringify(proposal.preview_json, null, 2)}</pre>
        </div>
      ) : null}
      {!isMechanicFindingAction(proposal.action_type) && (
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
            {t('approvals.payloadJson')}:
          </div>
          <pre>{JSON.stringify(proposal.payload_json, null, 2)}</pre>
        </div>
      )}
    </div>
  )
}

/** Bulk selection of a card; absent for cards that cannot be selected (HUMAN_ONLY, not pending, no access). */
export interface ProposalCardSelection {
  checked: boolean
  onChange: (checked: boolean) => void
}

function SelectBox({ proposal, selection }: { proposal: AgentProposal; selection: ProposalCardSelection }) {
  const { t } = useTranslation('agent')
  return (
    <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={selection.checked}
        onChange={(event) => selection.onChange(event.target.checked)}
        aria-label={t('approvals.batch.select', { id: proposal.id.slice(0, 8) })}
        className="h-5 w-5 cursor-pointer accent-primary"
        data-testid={`select-${proposal.id}`}
      />
    </label>
  )
}

interface ProposalCardProps {
  proposal: AgentProposal
  isExpanded: boolean
  isActionPending: boolean
  onExpandedChange: (id: string | null) => void
  onApprove: (proposal: AgentProposal) => void
  onReject: (proposal: AgentProposal) => void
  onComplete: (proposal: AgentProposal) => void
  onSelectTraceId?: (traceId: string) => void
  selection?: ProposalCardSelection
  /** Why the last bulk approval of this card failed. */
  failureReason?: string
  /** Shown inside an order group: the group header carries the order context, the title names the line. */
  inGroup?: boolean
}

const cardClassName = (compact: boolean) =>
  cn(
    'rounded-lg border border-border bg-card shadow-sm transition hover:border-muted-foreground/40',
    compact ? 'space-y-2 p-3' : 'space-y-4 p-5',
  )

const noticeClassName =
  'rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive'

/** Why the last bulk approval failed, or the stored reason of a failed / conflicting proposal. */
function ReasonNotices({ proposal, failureReason }: { proposal: AgentProposal; failureReason?: string }) {
  const { t } = useTranslation('agent')
  const localize = useReasonLocalizer()
  if (failureReason) {
    return (
      <div role="alert" className={noticeClassName} data-testid={`batch-failure-${proposal.id}`}>
        {t('approvals.batch.failed', { reason: failureReason })}
      </div>
    )
  }
  const stored = storedReason(proposal, t, localize)
  return stored ? (
    <div role="note" className={noticeClassName} data-testid={`proposal-reason-${proposal.id}`}>
      {stored}
    </div>
  ) : null
}

/** Advisory banner of a manual-only proposal; gone once the work is marked done. */
function HumanOnlyNotice({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  if (proposal.tier !== 'HUMAN_ONLY' || isManuallyCompleted(proposal)) return null
  return (
    <div className="rounded-md border border-info/30 bg-info/10 p-3 text-xs text-info">
      <p className="leading-relaxed">{t('approvals.humanOnlyNotice')}</p>
    </div>
  )
}

/**
 * The subject block of a card and the generic change list. Field changes of
 * customers and vehicles are named in the subject block (old → new), so the
 * generic list is left out there.
 */
function resolveCardSubject(
  proposal: AgentProposal,
  compactLine: boolean,
  t: TFunction<'agent'>,
): { subject: ProposalSubject | null; changes: ProposalWouldChange[] } {
  const subject = compactLine ? null : buildProposalSubject(proposal, t)
  if (subject?.changes.length) return { subject, changes: [] }
  const changes = supervisionChangesForProposal(
    proposal.action_type,
    proposal.preview_json,
    parseWouldChangeFromPreview(proposal.preview_json),
  )
  return { subject, changes }
}

export function ProposalCard({
  proposal,
  isExpanded,
  isActionPending,
  onExpandedChange,
  onApprove,
  onReject,
  onComplete,
  onSelectTraceId,
  selection,
  failureReason,
  inGroup = false,
}: ProposalCardProps) {
  const { t } = useTranslation('agent')
  const payload = (proposal.payload_json ?? {}) as Payload
  const isWorkshopOrderLine = isWorkshopOrderLineAction(proposal.action_type)
  const compactLine = inGroup && isWorkshopOrderLine
  const { subject, changes: defaultChanges } = resolveCardSubject(proposal, compactLine, t)

  return (
    <div
      className={cardClassName(compactLine)}
      data-testid={`proposal-card-${proposal.id}`}
    >
      <ProposalWarnings proposal={proposal} />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          {selection ? <SelectBox proposal={proposal} selection={selection} /> : null}
          <ProposalSummary
            proposal={proposal}
            payload={payload}
            isWorkshopOrderLine={isWorkshopOrderLine}
            inGroup={compactLine}
          />
        </div>
        <ProposalActions
          proposal={proposal}
          isActionPending={isActionPending}
          onApprove={onApprove}
          onReject={onReject}
          onComplete={onComplete}
        />
      </div>

      <ReasonNotices proposal={proposal} failureReason={failureReason} />

      {/* In an order group the group header carries the estimate notice. */}
      <ProposalEstimateImpact proposal={proposal} hidden={compactLine} />
      <DuplicateLineHint proposal={proposal} />

      <HumanOnlyNotice proposal={proposal} />

      <ProposalSubjectSummary proposal={proposal} subject={subject} />

      <ProposalDuplicateHint proposal={proposal} />

      <ChangePreview proposal={proposal} changes={defaultChanges} />

      {isMechanicFindingAction(proposal.action_type) && <MechanicFindingEvidence proposal={proposal} />}

      {isWorkshopOrderLine && !compactLine && (
        <ProposedLinesTable proposal={proposal} payload={payload} />
      )}

      <ProposalFooter
        proposal={proposal}
        payload={payload}
        isExpanded={isExpanded}
        onExpandedChange={onExpandedChange}
        showAmount={!compactLine}
      />

      {isExpanded && compactLine && (
        <ProposedLinesTable proposal={proposal} payload={payload} compact />
      )}

      {isExpanded && (
        <ProposalDetailsPanel
          proposal={proposal}
          isWorkshopOrderLine={isWorkshopOrderLine}
          onSelectTraceId={onSelectTraceId}
        />
      )}
    </div>
  )
}
