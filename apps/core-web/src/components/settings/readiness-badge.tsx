import { CircleCheck } from 'lucide-react'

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

/** OK state of a readiness check: a check mark only, the text is for assistive technology (AUT-2617). */
export function ReadyMark({ label }: { label: string }) {
  return <CircleCheck role="img" aria-label={label} className="h-5 w-5 shrink-0 text-success" />
}
