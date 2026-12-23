import { RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

type DashboardCardErrorProps = {
  onRetry: () => void
  /** Show a "–" placeholder where the number would be (stat cards). */
  showPlaceholder?: boolean
  message?: string
  /** Narrow tiles: the retry is an icon button (its name stays "Erneut versuchen"). */
  compact?: boolean
}

/** Shared error state for dashboard cards: never a fake 0, always a retry that reloads only this card. */
export function DashboardCardError({ onRetry, showPlaceholder = true, message, compact = false }: DashboardCardErrorProps) {
  const { t } = useTranslation('common')
  return (
    <div role="alert" data-testid="dashboard-card-error" className="relative z-10">
      {showPlaceholder ? <div className="text-3xl font-bold text-muted-foreground">–</div> : null}
      <p className={compact ? 'text-xs text-destructive' : 'text-sm text-destructive'}>{message ?? t('dashboard.cardLoadFailed')}</p>
      <Button
        type="button"
        variant="outline"
        size={compact ? 'icon' : 'sm'}
        className={compact ? 'mt-2 size-11' : 'mt-2 max-sm:min-h-11'}
        aria-label={compact ? t('dashboard.retry') : undefined}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onRetry()
        }}
      >
        {compact ? <RotateCw aria-hidden="true" /> : t('dashboard.retry')}
      </Button>
    </div>
  )
}
