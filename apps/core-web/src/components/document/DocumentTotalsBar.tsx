import type { ReactNode } from 'react'

import { useStickyBottomChromeHeight } from '@/components/layout/use-sticky-bottom-chrome-height'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import type { TaxSummary } from '@/pages/sales-orders/sales-order-tax'

export interface DocumentTotalLine {
  /** Stable key, e.g. the VAT rate. */
  id: string
  /** Translated label, e.g. "MwSt. 20 %". */
  label: string
  /** Formatted amount. */
  text: string
  testId?: string
  /** Short state behind the amount, e.g. "Offen". */
  badge?: ReactNode
  /** Stays visible on a phone with one row, e.g. the open value of an order. Only for lines before net. */
  onPhone?: boolean
}

export interface DocumentTotalsBarProps {
  /** Id of the section, e.g. a skip target. */
  id?: string
  /** Left out, with all other amounts, where nothing is to pay (a cancelled order). */
  net?: DocumentTotalLine
  /** One line per VAT rate, or a single line. */
  vat?: readonly DocumentTotalLine[]
  /** Left out for a document that knows only net (a purchase order): then net is the large amount. */
  gross?: DocumentTotalLine
  /** Before net, e.g. the discount of all lines. */
  leading?: readonly DocumentTotalLine[]
  /** What was already paid and what is left; then the amount to pay is the large one, not gross. */
  due?: { lines: readonly DocumentTotalLine[]; total: DocumentTotalLine }
  /** Net stands out too, e.g. for a company that deducts the VAT. */
  netStands?: boolean
  /** Short note next to the totals, e.g. the over-approval hint. */
  hint?: ReactNode
  /** The ONE primary action of the page. */
  primaryAction: ReactNode
  /** Why the primary action is disabled: one short visible line under it, linked by the caller with `aria-describedby`. */
  disabledReason?: { id: string; text: string | null | undefined }
  /** The reason has a line of its own that is always there, so the bar keeps its height while the page loads. */
  steadyReason?: boolean
  /** Further quiet actions: left of the primary action, on a phone in a row below it. */
  secondaryRow?: ReactNode
  /** Content that expands below the bar (e.g. the checkout panel). */
  children?: ReactNode
  /** The expanded content scrolls inside the bar on phones. */
  expanded?: boolean
  /** Translated accessible name of the totals. */
  label?: string
  className?: string
  /** Phone: one row (gross + action), net and VAT only on the larger screens. */
  compactOnPhone?: boolean
}

/** Classes that differ on a phone with one row; empty where every line stays. */
const LAYOUT = {
  full: { inner: '', row: 'flex-wrap', lines: '', summary: '', action: '', reason: '', total: '' },
  compact: {
    inner: 'max-md:py-1',
    row: 'flex-nowrap max-md:items-center max-md:gap-x-3',
    lines: 'max-md:hidden',
    // The amount keeps its width; a long button text breaks into a second line instead of covering it.
    summary: 'max-md:min-w-min max-md:flex-1',
    action: 'max-md:w-auto md:shrink-0 max-md:[&_:is(a,button)]:h-auto max-md:[&_:is(a,button)]:min-h-11 max-md:[&_:is(a,button)]:whitespace-normal',
    // A long reason must not push the amount aside.
    reason: 'max-w-sm max-md:max-w-48',
    // The label above the amount: beside a button there is no width for both.
    total: 'max-md:flex-col max-md:gap-0 max-sm:*:self-start',
  },
}
type Layout = (typeof LAYOUT)[keyof typeof LAYOUT]

type Amounts = Pick<DocumentTotalsBarProps, 'net' | 'vat' | 'gross' | 'leading' | 'due' | 'netStands'>

/** The amounts in reading order; exactly one is large: what is left to pay, else gross, else net. No amount: nothing. */
function AmountList({ net, vat = [], gross, leading = [], due, netStands, layout }: Amounts & { layout: Layout }) {
  const large = due?.total ?? gross ?? net
  if (!large) return null
  const quiet = [...leading.map((line) => ({ line, className: line.onPhone ? '' : layout.lines })),
    ...(net ? [{ line: net, className: cn(layout.lines, netStands && '[&>dd]:font-semibold') }] : []),
    ...[...vat, ...(due && gross ? [gross] : []), ...(due?.lines ?? [])].map((line) => ({ line, className: layout.lines }))]
    .filter(({ line }) => line !== large)
  return (
    <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
      {quiet.map(({ line, className }) => (
        <Line key={line.id} line={line} className={className} />
      ))}
      <Line line={large} strong className={layout.total} />
    </dl>
  )
}

/**
 * Sticky bottom bar of a document: net, VAT per rate, gross, a hint slot and the one primary action. Publishes its
 * height (`useStickyBottomChromeHeight`, `data-sticky-bottom-chrome`) so toasts and the phone action bar stay clear.
 */
export function DocumentTotalsBar({
  id,
  hint,
  primaryAction,
  disabledReason,
  secondaryRow,
  children,
  expanded = false,
  label,
  className,
  compactOnPhone = false,
  steadyReason = false,
  ...amounts
}: DocumentTotalsBarProps) {
  const isMobile = useIsMobile()
  const layout = LAYOUT[compactOnPhone ? 'compact' : 'full']
  const stickyChromeRef = useStickyBottomChromeHeight<HTMLDivElement>()
  const reasonLine = disabledReason ? { id: disabledReason.id, reason: disabledReason.text } : null
  return (
    <section
      id={id}
      aria-label={label}
      data-sticky-bottom-chrome=""
      data-testid="document-totals"
      className={cn(
        'sticky bottom-[var(--phone-nav-h)] z-20 -mx-4 md:-mx-6',
        // On a wide screen the bar runs to both edges; its content stays in line with the columns. A border image is
        // painted outside the box without making the page wider: 12px shadow, 1px line, then the surface.
        '[border-image:linear-gradient(to_bottom,transparent,rgb(15_23_42/0.08)_12px,var(--border)_12px,var(--border)_13px,var(--card)_13px)_fill_0//12px_100vw_0]',
        expanded && 'max-md:max-h-[calc(100dvh-var(--phone-nav-h))] max-md:overflow-y-auto',
        className,
      )}
    >
      <div
        ref={stickyChromeRef}
        data-sticky-bottom-chrome-measure=""
        className={cn(
          'px-4 pt-3 pb-4 md:px-6 md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]',
          layout.inner,
          steadyReason && 'pb-2 md:pb-2',
        )}
      >
        <div className={cn('flex items-end justify-between gap-x-6 gap-y-3', layout.row)}>
          <div className={cn('min-w-0 space-y-1', layout.summary)}>
            <AmountList {...amounts} layout={layout} />
            {hint}
          </div>
          <div className={cn('flex min-w-0 flex-col items-end gap-1 max-md:w-full max-md:items-stretch', layout.action)}>
            {secondaryRow && !isMobile ? <div className="flex flex-wrap items-center justify-end gap-2">{secondaryRow}{primaryAction}</div> : primaryAction}
            {reasonLine && !steadyReason ? <DisabledReason {...reasonLine} className={cn('text-right max-md:text-left', layout.reason)} /> : null}
          </div>
        </div>
        {steadyReason ? <SteadyReasonLine reasonLine={reasonLine} /> : null}
        {isMobile ? secondaryRow : null}
      </div>
      {children}
    </section>
  )
}

/** The reason on its own line, which keeps its height while it is empty. */
function SteadyReasonLine({ reasonLine }: { reasonLine: { id: string; reason: string | null | undefined } | null }) {
  if (!reasonLine) return null
  return (
    <div className="mt-1 h-4 text-right">
      <DisabledReason {...reasonLine} className="truncate" />
    </div>
  )
}

function Line({ line, strong = false, className }: { line: DocumentTotalLine; strong?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-baseline gap-2', className)} data-testid={line.testId}>
      <dt className={cn('whitespace-nowrap text-xs uppercase tracking-wide text-muted-foreground', strong && 'font-medium')}>
        {line.label}
      </dt>
      <dd className={cn('whitespace-nowrap tabular-nums', strong ? 'text-xl font-semibold tracking-tight' : 'text-sm')}>
        {line.text}
      </dd>
      {line.badge ? <dd className="self-center">{line.badge}</dd> : null}
    </div>
  )
}

/** The VAT lines of a `TaxSummary` (as the sales order footer uses it), one per rate. */
export function vatLinesFromTaxSummary(
  summary: Pick<TaxSummary, 'buckets'>,
  labelOf: (rate: number) => string,
  format: (amount: number) => string,
): DocumentTotalLine[] {
  return summary.buckets.map((bucket) => ({
    id: String(bucket.rate),
    label: labelOf(bucket.rate),
    text: format(bucket.tax),
    testId: `document-total-tax-${bucket.rate}`,
  }))
}
