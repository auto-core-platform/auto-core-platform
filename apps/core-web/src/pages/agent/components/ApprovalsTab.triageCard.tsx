import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Clock, ExternalLink } from 'lucide-react'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { AgentSupervisionTriageItem } from '@/api/agent-supervision-triage'
import { formatDateTime } from '@/lib/format'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { triageSeenChildId } from '@/features/actions/agent-supervision-actions'
import { SwitchSiteButton } from './ApprovalsTab.switchSite'
import { TriageSubject } from './ApprovalsTab.triageSubject'
import { triageAgeText, triageHintLabel, triageOpenLabel } from './triage-hint'
import { useTriageSeen } from './use-triage-seen'

const TRIAGE_STATUS_BY_KIND: Partial<
  Record<AgentSupervisionTriageItem['kind'], string>
> = {
  OVERDUE_LOANER: 'OUT_OF_STOCK',
  CUSTOMER_WAITING: 'WAITING_CUSTOMER',
  CUSTOMER_DECISION: 'IN_PROGRESS',
}

export function TriageCard({ item }: { item: AgentSupervisionTriageItem }) {
  const { t } = useTranslation('agent')
  const reasonLabel = t(`approvals.triageReason.${item.reason}`, {
    defaultValue: item.reason,
  })

  const age = triageAgeText(t, item)
  const seen = useTriageSeen([item])

  return (
    <article
      className="rounded-lg border border-border bg-card p-5 shadow-sm transition hover:border-muted-foreground/40"
      data-testid={`triage-card-${item.kind}-${item.entity_id}`}
      aria-label={reasonLabel}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              status={TRIAGE_STATUS_BY_KIND[item.kind] ?? 'PENDING'}
              label={reasonLabel}
            />
            {age ? <span className="text-xs font-semibold text-destructive">{age}</span> : null}
          </div>
          <TriageSubject item={item} />
          <p className="text-xs text-muted-foreground">
            <Clock className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            {formatDateTime(item.created_at)}
            {item.due_at
              ? ` · ${t('approvals.dueAt')} ${formatDateTime(item.due_at)}`
              : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RegistryActionByIdButton
            definitions={seen.definitions}
            actionId={triageSeenChildId(item.entity_id)}
            record={seen.record}
            runContext={seen.runContext}
            access={seen.access}
            variant="ghost"
            size="sm"
            label={t('approvals.seen.button')}
            aria-label={t('approvals.seen.buttonFor', { hint: triageHintLabel(t, item) })}
            loading={seen.isPending}
            className="pointer-coarse:min-h-11"
            data-testid={`triage-seen-${item.entity_id}`}
          />
          {item.subject?.other_site_name ? (
            // The record page only lists the active site: switch first, then open.
            <SwitchSiteButton
              siteId={item.site_id}
              siteName={item.subject.other_site_name}
              proposalId={item.entity_id}
            />
          ) : (
            <Link
              to={item.record_link}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 pointer-coarse:min-h-11 text-xs font-semibold text-foreground hover:bg-muted/50"
              data-testid={`triage-open-${item.entity_id}`}
            >
              {triageOpenLabel(t, item.reason)}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </article>
  )
}
