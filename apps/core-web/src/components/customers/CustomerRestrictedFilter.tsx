import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

type Props = {
  restrictedOnly: boolean
  onToggle: (next: boolean) => void
}

export function CustomerRestrictedFilter({ restrictedOnly, onToggle }: Props) {
  const { t } = useTranslation('customers')

  return (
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
  )
}
