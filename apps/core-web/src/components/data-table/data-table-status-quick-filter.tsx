import { Button } from '@/components/ui/button'
import { useStatusLabel } from '@/lib/i18n/enum-labels'

type StatusQuickFilterProps = {
  statuses: readonly string[]
  /** The applied status; `undefined` shows every status. */
  active: string | undefined
  /** Match counts per status; only statuses present here show a count. */
  counts?: Partial<Record<string, number>>
  /** Replaces the shared status label where a list means something else by it. */
  labels?: Partial<Record<string, string>>
  onChange: (status: string | undefined) => void
}

function StatusQuickFilterChip({
  status,
  label: labelOverride,
  pressed,
  count,
  onToggle,
}: {
  status: string
  label: string | undefined
  pressed: boolean
  count: number | undefined
  onToggle: () => void
}) {
  const statusLabel = useStatusLabel(status)
  const label = labelOverride ?? statusLabel
  return (
    <Button
      type="button"
      size="sm"
      variant={pressed ? 'secondary' : 'outline'}
      aria-pressed={pressed}
      onClick={onToggle}
      className="h-11 px-3 md:h-8"
      data-testid={`status-quick-filter-${status}`}
    >
      {count === undefined ? label : `${label} (${count})`}
    </Button>
  )
}

/** One-tap status chips for document lists; the applied status lives in the URL (`filter_status`). */
export function DataTableStatusQuickFilter({ statuses, active, counts, labels, onChange }: StatusQuickFilterProps) {
  return (
    <div className="flex flex-wrap gap-2" role="group" data-testid="status-quick-filter">
      {statuses.map((status) => (
        <StatusQuickFilterChip
          key={status}
          status={status}
          label={labels?.[status]}
          pressed={active === status}
          count={counts?.[status]}
          onToggle={() => onChange(active === status ? undefined : status)}
        />
      ))}
    </div>
  )
}
