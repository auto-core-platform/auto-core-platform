import { useTranslation } from 'react-i18next'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { describeApproval } from '@/features/workshop/workshop-estimate-decision'
import { formatDateTime } from '@/lib/format'

/** The withdrawn decisions of a version, newest first: what was decided, who withdrew it, when and why (AUT-3892). */
export function RevokedDecisions({ approvals }: { approvals: WorkshopEstimateVersionSummary['revoked_approvals'] | undefined }) {
  const { t } = useTranslation('workshop')
  if (!approvals?.length) return null
  return (
    <ul className="space-y-1 text-xs text-muted-foreground" data-testid="estimate-revoked-decisions">
      {approvals.map((approval) => (
        <li key={approval.id} className="break-words">
          {/* A withdrawn decision carries no names: only how and when it was taken. */}
          <s>
            {describeApproval({
              ...approval,
              amount_quoted_gross: null,
              customer_reaction: null,
              note: null,
              recorded_by_user_id: null,
              recorded_by_name: null,
              recorded_at: approval.decided_at,
              customer_name: null,
              without_send: false,
              decline_reason: null,
              decline_comment: null,
            })}
          </s>
          <span className="block">
            {t('estimateDecision.revoked.line', {
              at: formatDateTime(approval.revoked_at),
              by: approval.revoked_by_name ? t('estimateDecision.revoked.by', { name: approval.revoked_by_name }) : '',
              reason: approval.revoke_reason,
              interpolation: { escapeValue: false },
            })}
            {approval.revoked_by_customer ? t('estimateDecision.revoked.byCustomer') : ''}
          </span>
        </li>
      ))}
    </ul>
  )
}
