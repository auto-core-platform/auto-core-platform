import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export interface DocumentFact {
  /** Stable key. */
  id: string
  /** Translated label, e.g. "Im Haus seit". */
  label: string
  /** Translated, formatted value. */
  value: ReactNode
  testId?: string
}

export interface DocumentFactsBarProps {
  /** Only the facts that exist for the document; with none the bar renders nothing. */
  facts: readonly DocumentFact[]
  /** One optional secondary action at the end of the row. */
  action?: ReactNode
  /** Translated accessible name of the group. */
  label?: string
  className?: string
}

/** One row of label/value facts directly under the header. Wraps on narrow screens. Semantic `<dl>`. */
export function DocumentFactsBar({ facts, action, label, className }: DocumentFactsBarProps) {
  if (facts.length === 0 && !action) return null
  return (
    <div
      role="group"
      aria-label={label}
      data-testid="document-facts"
      className={cn(
        'flex min-w-0 flex-wrap items-center justify-between gap-x-8 gap-y-2 rounded-lg border bg-card px-4 py-2.5 text-sm',
        className,
      )}
    >
      <dl className="flex min-w-0 flex-wrap items-baseline gap-x-8 gap-y-1">
        {facts.map((fact) => (
          <div key={fact.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2" data-testid={fact.testId}>
            <dt className="text-muted-foreground">{fact.label}</dt>
            <dd className="min-w-0 break-words font-medium">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}
