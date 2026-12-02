import { formatStatusLabel, useStatusLabel } from '@/lib/i18n/enum-labels'
import { cn } from '@/lib/utils'
import { NEUTRAL, statusClassMap } from './status-class-map'

export { formatStatusLabel }

interface StatusBadgeProps {
  status: string
  label?: string
  className?: string
  compact?: boolean
}

export function StatusBadge({ status, label, className, compact }: StatusBadgeProps) {
  const statusLabel = useStatusLabel(status)
  const text = label ?? statusLabel

  return (
    <span
      className={cn(
        'inline-flex items-center border',
        compact
          ? 'size-3 shrink-0 justify-center rounded-full before:size-1.5 before:rounded-full before:bg-current'
          : 'rounded-md px-2.5 py-1 text-xs font-medium leading-none',
        statusClassMap[status] ?? NEUTRAL,
        className,
      )}
      title={compact ? text : undefined}
    >
      {compact ? <span className="sr-only">{text}</span> : text}
    </span>
  )
}
