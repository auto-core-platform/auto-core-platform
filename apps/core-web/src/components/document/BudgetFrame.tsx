import { cn } from '@/lib/utils'

export type BudgetTone = 'neutral' | 'warning'

export interface BudgetFrameValues {
  approved: string
  current: string
  /** Signed difference, formatted, e.g. "+€ 54,00". */
  differenceText: string
  /** Behind the difference, e.g. "+25,0 %". */
  differenceDetail?: string
}

export interface BudgetFrameProps {
  /** Translated heading of the frame. */
  title: string
  approvedLabel: string
  currentLabel: string
  differenceLabel: string
  /** `warning` marks the difference. */
  tone?: BudgetTone
  values: BudgetFrameValues
  /** Prefix of the `data-testid`s: `<id>`, `<id>-approved`, `<id>-current`, `<id>-difference`. */
  testId?: string
  className?: string
}

/** Approved, current and the difference, one line each. The page decides the tone and passes translated, formatted text. */
export function BudgetFrame({ title, approvedLabel, currentLabel, differenceLabel, tone = 'neutral', values, testId = 'budget-frame', className }: BudgetFrameProps) {
  const detail = values.differenceDetail ? ` (${values.differenceDetail})` : ''
  return (
    <dl aria-label={title} className={cn('space-y-0.5 text-sm tabular-nums', className)} data-testid={testId}>
      <Row label={approvedLabel} value={values.approved} testId={`${testId}-approved`} />
      <Row label={currentLabel} value={values.current} testId={`${testId}-current`} />
      <Row label={differenceLabel} value={values.differenceText + detail} tone={tone} testId={`${testId}-difference`} />
    </dl>
  )
}

function Row({ label, value, tone, testId }: { label: string; value: string; tone?: BudgetTone; testId: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('font-medium', tone === 'warning' && 'text-warning')} data-testid={testId} data-tone={tone}>
        {value}
      </dd>
    </div>
  )
}
