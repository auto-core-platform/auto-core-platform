import { FileWarning } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

type Props = {
  active: boolean
  onToggle: (next: boolean) => void
}

/** List filter "DSGVO veraltet": customers whose signed privacy notice is older than a version that needs a new signature. */
export function CustomerPrivacyStaleFilter({ active, onToggle }: Props) {
  const { t } = useTranslation('customers')
  return (
    <Button
      type="button"
      variant={active ? 'default' : 'outline'}
      size="sm"
      className="h-9 max-w-full min-w-0 max-sm:min-h-11 gap-1.5"
      aria-pressed={active}
      data-testid="customer-privacy-stale-filter"
      data-action-exempt="ui-state"
      onClick={() => onToggle(!active)}
    >
      <FileWarning className="h-4 w-4 shrink-0" />
      <span className="truncate">{t('list.filters.privacyStale')}</span>
    </Button>
  )
}
