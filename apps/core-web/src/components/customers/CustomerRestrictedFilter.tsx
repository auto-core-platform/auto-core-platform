import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

type Props = {
  restrictedOnly: boolean
  /** Restricted customers hidden from the default list; `undefined` while unknown. */
  hiddenCount?: number
  onToggle: (next: boolean) => void
}

export function CustomerRestrictedFilter({ restrictedOnly, hiddenCount, onToggle }: Props) {
  const { t } = useTranslation('customers')
  const showHidden = !restrictedOnly && hiddenCount !== undefined && hiddenCount > 0

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant={restrictedOnly ? 'default' : 'outline'}
        size="sm"
        className="h-9 max-sm:min-h-11 gap-1.5"
        aria-pressed={restrictedOnly}
        data-testid="customer-restricted-filter"
        onClick={() => onToggle(!restrictedOnly)}
      >
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <span>{t('list.filters.restricted')}</span>
      </Button>
      {showHidden ? (
        <span className="text-xs text-muted-foreground" data-testid="customer-restricted-hidden-hint">
          {t('list.filters.hidden', { count: hiddenCount })}
        </span>
      ) : null}
    </div>
  )
}
