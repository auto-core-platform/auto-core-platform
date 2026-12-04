import { StatusBadge } from '@/components/status/StatusBadge'

export type CustomerBlockLevelValue = 'NONE' | 'INVOICING' | 'ALL'

export function isCustomerBlocked(
  blockLevel?: string | null,
): blockLevel is 'INVOICING' | 'ALL' {
  return blockLevel === 'INVOICING' || blockLevel === 'ALL'
}

export function CustomerBlockBadge({
  blockLevel,
  blockReason,
  showReason = true,
  className,
}: {
  blockLevel?: string | null
  blockReason?: string | null
  showReason?: boolean
  className?: string
}) {
  if (!isCustomerBlocked(blockLevel)) {
    return null
  }
  const status = blockLevel === 'ALL' ? 'BLOCKED_ALL' : 'BLOCKED_INVOICING'
  return (
    <span
      title={blockReason ?? undefined}
      className={className ? `inline-flex flex-wrap items-center gap-1.5 ${className}` : 'inline-flex flex-wrap items-center gap-1.5'}
    >
      <StatusBadge status={status} />
      {showReason && blockReason ? (
        <span className="text-xs text-destructive">{blockReason}</span>
      ) : null}
    </span>
  )
}
