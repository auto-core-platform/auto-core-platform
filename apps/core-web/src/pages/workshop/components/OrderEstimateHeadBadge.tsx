import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { FileText } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { useWorkshopOrderEstimate } from '@/api/workshop-estimates'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatDate } from '@/lib/format/display'

/** The newest version is last: the backend returns versions oldest first. */
function latestVersion(versions: WorkshopEstimateVersionSummary[] | undefined): WorkshopEstimateVersionSummary | null {
  return versions && versions.length > 0 ? versions[versions.length - 1] : null
}

function EstimateHeadBadgeLink({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const { data } = useWorkshopOrderEstimate(orderId)
  const latest = latestVersion(data?.versions)
  if (!latest) return null

  const status = t(`estimateDecision.badge.${latest.status}`)
  const label =
    latest.status === 'SENT' && latest.valid_until
      ? t('orderHeader.estimateBadge.withValidity', {
          version: latest.version,
          status,
          validUntil: formatDate(latest.valid_until),
        })
      : t('orderHeader.estimateBadge.plain', { version: latest.version, status })
  const anchor = `estimate-version-${latest.version}`

  return (
    <Link
      to={{ hash: `#${anchor}` }}
      data-testid="order-estimate-head-badge"
      aria-label={t('orderHeader.estimateBadge.jump', { label })}
      onClick={() => document.getElementById(anchor)?.scrollIntoView?.({ block: 'center' })}
      className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-md text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {data?.estimate_number} · {label}
      </span>
    </Link>
  )
}

/** Header badge with the estimate number, version and state; it jumps to the estimate card. Advisors only. */
export function OrderEstimateHeadBadge({ orderId }: { orderId: string }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null
  return <EstimateHeadBadgeLink orderId={orderId} />
}
