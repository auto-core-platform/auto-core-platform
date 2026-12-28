import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { StatusBadge } from '@/components/status/StatusBadge'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { isEstimateFollowUpStatus, type EstimateListRow } from '@/features/actions/estimate-row-actions'
import { formatEstimateMoney } from '@/features/workshop/workshop-estimate-decision'
import { formatDate, formatDateTime, formatLocalDateInZone } from '@/lib/format'
import { daysUntil, viennaToday } from '@/lib/remaining-days'
import { EstimateFollowUpSummary } from './EstimateFollowUpSummary'

const EMPTY_CELL = '—'
/** A sent estimate that runs out within this many days is highlighted. */
export const ESTIMATE_URGENT_DAYS = 3

/** Whole days until the validity of an estimate ends, counted on the Vienna calendar day. */
export function estimateDaysLeft(validUntil: string, today: string = viennaToday()): number {
  return daysUntil(formatLocalDateInZone(new Date(validUntil), 'Europe/Vienna'), today)
}

/** "Gültig bis" with the time left of a sent estimate ("läuft in 2 Tagen ab"), red up to 3 days, and a mark once expired. */
export function EstimateValidUntilCell({ row, today }: { row: EstimateListRow; today?: string }) {
  const { t } = useTranslation('workshop')
  if (!row.valid_until) return <span>{EMPTY_CELL}</span>
  const date = formatDate(row.valid_until)
  if (row.status === 'EXPIRED') {
    return (
      <span className="font-medium text-destructive">
        {date}
        <span className="ml-2 text-xs">{t('estimateList.expiry.expired')}</span>
      </span>
    )
  }
  if (row.status !== 'SENT') return <span>{date}</span>
  const days = estimateDaysLeft(row.valid_until, today)
  const urgent = days <= ESTIMATE_URGENT_DAYS
  const label =
    days <= 0
      ? t('estimateList.expiry.today')
      : days === 1
        ? t('estimateList.expiry.tomorrow')
        : t('estimateList.expiry.inDays', { count: days })
  return (
    <div className="space-y-0.5" data-testid="estimate-expiry" data-urgent={urgent}>
      <div>{date}</div>
      {urgent ? (
        <StatusBadge status="GEWAEHRLEISTUNG_EXPIRED" label={label} />
      ) : (
        <div className="text-xs text-muted-foreground">{label}</div>
      )}
    </div>
  )
}

/** "Stand" of the follow-up with, given the permission, the button that opens the dialog. */
export function EstimateFollowUpCell({
  row,
  canFollowUp,
  onFollowUp,
}: {
  row: EstimateListRow
  canFollowUp: boolean
  onFollowUp: (row: EstimateListRow) => void
}) {
  const { t } = useTranslation(['vehicles', 'workshop'])
  const blockReason = row.follow_up_call_block_reason
  const reason = blockReason ? t(`workshop:estimateList.followUpBlocked.${blockReason}`) : null
  const reasonId = `estimate-follow-up-reason-${row.version_id}`
  // Follow-up exists only for a sent estimate; a draft carries no "Stand" and no button (AUT-2534).
  if (!isEstimateFollowUpStatus(row.status)) return null
  return (
    <div className="space-y-2">
      {/* Stops the clicks of the popover and the button from opening the order (they bubble through React). */}
      <div role="presentation" className="flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-nowrap" onClick={(event) => event.stopPropagation()}>
        <EstimateFollowUpSummary followUp={row.follow_up} />
        {canFollowUp ? (
          <div>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11"
              disabled={reason !== null}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
              data-action-id={ENTITY_ACTION_IDS.estimateFollowUp}
              onClick={() => onFollowUp(row)}
            >
              {t('vehicles:followUp.action')}
            </Button>
            <DisabledReason id={reasonId} reason={reason} className="md:whitespace-nowrap" />
          </div>
        ) : null}
      </div>
      {row.customer_questions?.map((question, index) => (
        <p key={index} className="max-w-64 break-words text-xs whitespace-normal" data-testid="estimate-list-question">
          {question}
        </p>
      ))}
    </div>
  )
}

/** "Brutto": a sent estimate shows its fixed total; a draft shows the current order total as an italic preview, or marks itself empty. */
export function EstimateTotalCell({ row }: { row: EstimateListRow }) {
  const { t } = useTranslation('workshop')
  if (row.status !== 'DRAFT') return <span>{formatEstimateMoney(row.total_gross)}</span>
  if (row.draft_line_count === 0) {
    return (
      <span className="italic text-muted-foreground" data-testid="estimate-draft-empty">
        {t('estimateList.draft.empty')}
      </span>
    )
  }
  if (row.draft_line_count == null) return <span>{formatEstimateMoney(row.total_gross)}</span>
  return (
    <span className="italic" data-testid="estimate-draft-preview">
      {formatEstimateMoney(row.draft_preview_total_gross)}
      <span className="ml-1 text-xs text-muted-foreground">{t('estimateList.draft.preview')}</span>
    </span>
  )
}

/** "Gesendet am"; a draft was never sent, so it shows when it was created. */
export function EstimateSentAtCell({ row }: { row: EstimateListRow }) {
  const { t } = useTranslation('workshop')
  if (row.sent_at) return <span>{formatDateTime(row.sent_at)}</span>
  if (row.status !== 'DRAFT') return <span>{EMPTY_CELL}</span>
  return (
    <span className="text-muted-foreground" data-testid="estimate-draft-created">
      {t('estimateList.draft.createdOn', { date: formatDate(row.created_at) })}
    </span>
  )
}
