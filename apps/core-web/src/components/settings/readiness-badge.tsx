import { StatusBadge } from '@/components/status/StatusBadge'

interface ReadinessBadgeProps {
  isReady: boolean
  readyLabel?: string
  incompleteLabel: string
  missingList?: string
}

/** Completeness badge, deliberately separate from the active/inactive status. */
export function ReadinessBadge({
  isReady,
  readyLabel,
  incompleteLabel,
  missingList,
}: ReadinessBadgeProps) {
  if (isReady) return <StatusBadge status="READY" label={readyLabel ?? ''} />
  return (
    <span title={missingList}>
      <StatusBadge status="READINESS_INCOMPLETE" label={incompleteLabel} />
    </span>
  )
}
