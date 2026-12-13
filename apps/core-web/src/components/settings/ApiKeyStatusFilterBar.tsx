import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { API_KEY_STATUS_FILTERS, type ApiKeyStatusFilter } from './api-key-view'

export function ApiKeyStatusFilterBar({
  value,
  onChange,
}: {
  value: ApiKeyStatusFilter
  onChange: (next: ApiKeyStatusFilter) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div role='group' aria-label={t('apiKeys.filter.label')} className='flex flex-wrap gap-2'>
      {API_KEY_STATUS_FILTERS.map((filter) => (
        <Button
          key={filter}
          type='button'
          size='sm'
          variant={value === filter ? 'default' : 'outline'}
          aria-pressed={value === filter}
          className='min-h-11'
          onClick={() => onChange(filter)}
        >
          {t(`apiKeys.filter.${filter}`)}
        </Button>
      ))}
    </div>
  )
}
