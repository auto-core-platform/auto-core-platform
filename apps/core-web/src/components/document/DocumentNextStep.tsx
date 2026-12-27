import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface DocumentNextStepProps {
  /** Translated one-line sentence: what happens next, e.g. "Wartet auf Freigabe vom Kunden". */
  text: string
  /** Since when the document waits; shown relative ("seit 2 Std."), the exact time is the tooltip. */
  since?: Date | null
  /** Current time, for tests. */
  now?: Date
  /** One secondary action: a link or a ghost/link button. Never the primary action of the page. */
  action?: ReactNode
  /** Translated accessible name of the region, e.g. "Nächster Schritt". */
  label: string
  className?: string
  /** Red text for a wait that endangers a promise. */
  tone?: 'danger'
  'data-testid'?: string
}

type Elapsed = { unit: 'minutes' | 'hours' | 'days'; count: number }

/** Whole minutes (at least 1) below an hour, whole hours below a day, else whole days. */
export function elapsedSince(since: Date, now: Date): Elapsed {
  const minutes = Math.max(1, Math.floor((now.getTime() - since.getTime()) / 60_000))
  if (minutes < 60) return { unit: 'minutes', count: minutes }
  if (minutes < 24 * 60) return { unit: 'hours', count: Math.floor(minutes / 60) }
  return { unit: 'days', count: Math.floor(minutes / (24 * 60)) }
}

function SinceLabel({ since, now }: { since: Date; now: Date }) {
  const { t } = useTranslation('common')
  if (Number.isNaN(since.getTime())) return null
  const { unit, count } = elapsedSince(since, now)
  return (
    <>
      {', '}
      <time dateTime={since.toISOString()} title={formatDateTime(since)} className="whitespace-nowrap" data-testid="next-step-since">
        {t('nextStep.since', { duration: t(`nextStep.${unit}`, { count }) })}
      </time>
    </>
  )
}

/**
 * One calm line under the document header: what happens next, who or what it waits on and since when, with at most one
 * secondary action next to it. Derived by the page from status and data, never free input. It is a labelled region, not a
 * live region, and never takes focus. Wraps below 640px; the action keeps a 44px touch target.
 */
export function DocumentNextStep({ text, since, now, action, label, className, tone, 'data-testid': testId }: DocumentNextStepProps) {
  return (
    <section
      aria-label={label}
      data-testid={testId ?? 'document-next-step'}
      className={cn(
        'flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-dashed bg-muted/40 px-3 py-1.5 text-sm',
        className,
      )}
    >
      <p className="flex min-w-0 items-center gap-2 break-words">
        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className={cn('min-w-0 font-medium', tone === 'danger' && 'text-destructive')}>
          {text}
          {since ? <SinceLabel since={since} now={now ?? new Date()} /> : null}
        </span>
      </p>
      {action ? <div className="min-w-0 shrink-0 max-md:min-h-11 max-md:[&_a]:min-h-11 max-md:[&_button]:min-h-11">{action}</div> : null}
    </section>
  )
}
