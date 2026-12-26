import { useTranslation } from 'react-i18next'

import type { WarrantyApproval, WarrantyApprovalHint } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { formatDate } from '@/lib/format'
import { formatEur } from '../warranty-claims/warranty-claim-form'

/** One short line per hint. Hints only: nothing is blocked. */
function ApprovalHintList({ approval }: { approval: WarrantyApproval }) {
  const { t } = useTranslation('workshop')
  const text: Record<WarrantyApprovalHint, string> = {
    AWAITING_ANSWER: t('warranty.approval.hint.AWAITING_ANSWER'),
    WORK_STARTED_WITHOUT_ANSWER: t('warranty.approval.hint.WORK_STARTED_WITHOUT_ANSWER'),
    ENDS_SOON: t('warranty.approval.hint.ENDS_SOON', {
      date: approval.validUntil ? formatDate(approval.validUntil) : '',
    }),
    EXPIRED: t('warranty.approval.hint.EXPIRED', {
      date: approval.validUntil ? formatDate(approval.validUntil) : '',
    }),
    OVER_MAXIMUM: t('warranty.approval.hint.OVER_MAXIMUM', {
      amount: formatEur(approval.proposal?.overMaximumNet),
    }),
  }
  if (approval.hints.length === 0) return null
  return (
    <ul className="space-y-1">
      {approval.hints.map((hint) => (
        <li key={hint} className="flex flex-wrap items-center gap-2">
          {hint === 'EXPIRED' ? <Badge variant="destructive">{t('warranty.approval.expired')}</Badge> : null}
          <span>{text[hint]}</span>
        </li>
      ))}
    </ul>
  )
}

/** Hints, then who pays what of an approved request. */
export function ApprovalSummary({ approval }: { approval: WarrantyApproval }) {
  const { t } = useTranslation('workshop')
  const { proposal } = approval
  return (
    <div className="space-y-1 text-sm">
      <ApprovalHintList approval={approval} />
      {proposal ? (
        <>
          <p className="tabular-nums">
            {t('warranty.approval.proposal', {
              manufacturer: formatEur(proposal.manufacturerNet),
              rest: formatEur(proposal.restNet),
            })}
          </p>
          <p className="tabular-nums text-muted-foreground">
            {t('warranty.approval.proposalSplit', {
              parts: formatEur(proposal.manufacturerPartsNet),
              labor: formatEur(proposal.manufacturerLaborNet),
              work: formatEur(proposal.workNet),
            })}
          </p>
          {Number(proposal.restNet) > 0 ? <p>{t('warranty.approval.tellCustomer')}</p> : null}
        </>
      ) : null}
    </div>
  )
}
