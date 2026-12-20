import { Check } from 'lucide-react'

import { cn } from '@/lib/utils'

export type ProgressStep = {
  /** Stable key of the step. */
  id: string
  /** Translated step label. */
  label: string
}

type ProgressStepsProps = {
  /** The steps in order. */
  steps: readonly ProgressStep[]
  /** Index of the current step; -1 while no step is reached yet. Steps before it are shown as done. */
  current: number
  /** Translated accessible name of the list, e.g. "Auftragsfortschritt". */
  label: string
  className?: string
  'data-testid'?: string
}

/**
 * Read-only progress of a record through its steps (e.g. Angenommen → In Arbeit → Fertig → Abgerechnet). It only shows
 * where the record stands, derived by the page from the record's status: no step is clickable. For step navigation in
 * a flow, use buttons with `aria-current="step"` instead. Wraps on narrow screens.
 */
function ProgressSteps({ steps, current, label, className, 'data-testid': testId }: ProgressStepsProps) {
  return (
    <ol
      aria-label={label}
      data-testid={testId}
      className={cn('flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs', className)}
    >
      {steps.map((step, index) => {
        const done = index < current
        const isCurrent = index === current
        return (
          <li
            key={step.id}
            aria-current={isCurrent ? 'step' : undefined}
            data-state={isCurrent ? 'current' : done ? 'done' : 'upcoming'}
            className={cn('flex items-center gap-1', isCurrent ? 'font-semibold text-foreground' : 'text-muted-foreground')}
          >
            {done ? (
              <Check className="h-3 w-3 shrink-0" aria-hidden />
            ) : (
              <span
                aria-hidden
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full border',
                  isCurrent ? 'border-primary bg-primary' : 'border-muted-foreground/50',
                )}
              />
            )}
            {step.label}
          </li>
        )
      })}
    </ol>
  )
}

export { ProgressSteps }
