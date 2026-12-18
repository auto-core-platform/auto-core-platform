import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useRestrictedCustomerCount } from '@/api/customer-list'
import { Button } from '@/components/ui/button'

type Props = {
  restrictedOnly: boolean
  onToggle: (next: boolean) => void
}

export function CustomerRestrictedFilter({ restrictedOnly, onToggle }: Props) {
  const { t } = useTranslation('customers')
  const hiddenCount = useRestrictedCustomerCount()?.count ?? 0
  if (!restrictedOnly && hiddenCount === 0) return null
  const showHidden = !restrictedOnly

  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <Button
        type="button"
        variant={restrictedOnly ? 'default' : 'outline'}
        size="sm"
        className="h-9 max-w-full min-w-0 max-sm:min-h-11 gap-1.5"
        title={t('list.filters.restricted')}
        aria-pressed={restrictedOnly}
        data-testid="customer-restricted-filter"
        onClick={() => onToggle(!restrictedOnly)}
      >
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <span className="truncate">{t('list.filters.restricted')}</span>
      </Button>
      {showHidden ? (
        <span className="text-xs text-muted-foreground" data-testid="customer-restricted-hidden-hint">
          {t('list.filters.hidden', { count: hiddenCount })}
        </span>
      ) : null}
    </div>
  )
}
