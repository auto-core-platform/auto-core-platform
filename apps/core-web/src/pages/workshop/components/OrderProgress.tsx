import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export const ORDER_PROGRESS_STEPS = ['accepted', 'inProgress', 'done', 'invoiced'] as const
export type OrderProgressStep = (typeof ORDER_PROGRESS_STEPS)[number]

/**
 * Index of the current step, -1 while the car is not checked in yet (SCHEDULED: no step reached),
 * or null when no stepper is shown (CANCELLED, unknown status). Derived from the order status only.
 */
export function orderProgressIndex(status: string): number | null {
  switch (status) {
    case 'SCHEDULED':
      return -1
    case 'INTAKE':
      return 0
    case 'IN_PROGRESS':
      return 1
    case 'COMPLETED':
      return 2
    case 'INVOICED':
      return 3
    default:
      return null
  }
}

/** Read-only step indicator Angenommen > In Arbeit > Fertig > Abgerechnet. */
export function OrderProgress({ status }: { status: string }) {
  const { t } = useTranslation('workshop')
  const current = orderProgressIndex(status)
  if (current === null) return null
  return (
    <ol
      aria-label={t('orderProgress.label')}
      data-testid="order-progress"
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs"
    >
      {ORDER_PROGRESS_STEPS.map((step, index) => {
        const done = index < current
        const isCurrent = index === current
        return (
          <li
            key={step}
            aria-current={isCurrent ? 'step' : undefined}
            data-state={isCurrent ? 'current' : done ? 'done' : 'upcoming'}
            className={cn(
              'flex items-center gap-1',
              isCurrent ? 'font-semibold text-foreground' : done ? 'text-muted-foreground' : 'text-muted-foreground/70',
            )}
          >
            {done ? (
              <Check className="h-3 w-3 shrink-0" aria-hidden />
            ) : (
              <span
                aria-hidden
                className={cn('h-2 w-2 shrink-0 rounded-full border', isCurrent ? 'border-primary bg-primary' : 'border-muted-foreground/50')}
              />
            )}
            {t(`orderProgress.steps.${step}`)}
          </li>
        )
      })}
    </ol>
  )
}
