import { cn } from '@/lib/utils'

export type BudgetTone = 'neutral' | 'warning'

export interface BudgetFrameValues {
  /** Approved amount: formatted text and the number the bar is drawn from. */
  approved: { text: string; amount: number }
  current: { text: string; amount: number }
  /** Signed difference, formatted, e.g. "+€ 54,00". */
  differenceText: string
  /** Second line of the difference tile, e.g. "+25,0 %". */
  differenceDetail?: string
}

export interface BudgetFrameProps {
  /** Translated heading of the frame. */
  title: string
  approvedLabel: string
  currentLabel: string
  differenceLabel: string
  /** `warning` marks the difference tile and the part of the bar above the approved amount. */
  tone?: BudgetTone
  /** The amounts, or null while there is no approved amount. */
  values: BudgetFrameValues | null
  /** Shown instead of the tiles when `values` is null. */
  emptyText: string
  /** Small note under the bar, e.g. "All amounts gross". */
  note?: string
  /** Prefix of the `data-testid`s: `<id>`, `<id>-approved`, `<id>-current`, `<id>-difference`, `<id>-none`. */
  testId?: string
  className?: string
}

/** Share of the current amount that the approved amount covers, 0..1. */
export function approvedShare(approved: number, current: number): number {
  if (!(current > 0) || !Number.isFinite(approved) || !Number.isFinite(current)) return 1
  return Math.min(1, Math.max(0, approved / current))
}

/**
 * Approved / current / difference as three tiles with a thin bar showing the approved share of the current amount.
 * Presentation only: the page decides the tone and passes translated, formatted text. The tiles switch to three
 * columns by the width of the frame itself (container query), so they hold in a narrow column.
 */
export function BudgetFrame({
  title,
  approvedLabel,
  currentLabel,
  differenceLabel,
  tone = 'neutral',
  values,
  emptyText,
  note,
  testId = 'budget-frame',
  className,
}: BudgetFrameProps) {
  if (!values) {
    return (
      <p className={cn('text-sm text-muted-foreground', className)} data-testid={`${testId}-none`}>
        {emptyText}
      </p>
    )
  }
  const warning = tone === 'warning'
  const share = approvedShare(values.approved.amount, values.current.amount)
  return (
    <section
      aria-labelledby={`${testId}-title`}
      className={cn('@container/budget min-w-0 rounded-lg border p-3', className)}
      data-testid={testId}
    >
      <h3 id={`${testId}-title`} className="mb-2 text-sm font-semibold">
        {title}
      </h3>
      <dl className="grid grid-cols-1 gap-2 @min-[26rem]/budget:grid-cols-3">
        <Tile label={approvedLabel} value={values.approved.text} testId={`${testId}-approved`} />
        <Tile label={currentLabel} value={values.current.text} testId={`${testId}-current`} />
        <Tile
          label={differenceLabel}
          value={values.differenceText}
          detail={values.differenceDetail}
          tone={tone}
          testId={`${testId}-difference`}
        />
      </dl>
      <div
        aria-hidden
        data-testid={`${testId}-bar`}
        data-share={share.toFixed(3)}
        className={cn('mt-3 flex h-1.5 w-full overflow-hidden rounded-full', warning ? 'bg-warning' : 'bg-muted')}
      >
        <div className="h-full bg-primary" style={{ width: `${share * 100}%` }} />
      </div>
      {note ? <p className="mt-2 text-xs text-muted-foreground">{note}</p> : null}
    </section>
  )
}

function Tile({
  label,
  value,
  detail,
  tone,
  testId,
}: {
  label: string
  value: string
  detail?: string
  tone?: BudgetTone
  testId: string
}) {
  const warning = tone === 'warning'
  return (
    <div className={cn('min-w-0 rounded-md border px-3 py-2', warning ? 'border-warning/60' : 'bg-muted/40')}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn('break-words text-base font-semibold tabular-nums', warning && 'text-warning')}
        data-testid={testId}
        data-tone={tone}
      >
        {value}
      </dd>
      {detail ? <dd className={cn('text-xs tabular-nums', warning ? 'text-warning' : 'text-muted-foreground')}>{detail}</dd> : null}
    </div>
  )
}
