import { useTranslation } from 'react-i18next'

import type { PlatformTenant } from '@/api/platform-tenants'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/format/display'

type Props = {
  similar: PlatformTenant[]
  isPending: boolean
  onOpenTenant: (tenant: PlatformTenant) => void
  onConfirm: () => void
  onCancel: () => void
}

export function PlatformTenantSimilarWarning({ similar, isPending, onOpenTenant, onConfirm, onCancel }: Props) {
  const { t } = useTranslation('platform')

  return (
    <div role='alert' data-testid='platform-tenant-similar-warning' className='min-w-0 space-y-3 rounded-md border border-border bg-muted/50 px-3 py-3 text-sm'>
      <p className='font-medium'>{t('tenants.similar.title')}</p>
      <ul className='space-y-1'>
        {similar.map((tenant) => (
          <li key={tenant.id}>
            <Button
              type='button'
              variant='link'
              className='h-auto min-h-11 max-w-full whitespace-normal break-words p-0 text-left sm:min-h-0'
              onClick={() => onOpenTenant(tenant)}
            >
              {t('tenants.similar.item', {
                name: tenant.name,
                slug: tenant.slug,
                date: formatDate(tenant.createdAt),
              })}
            </Button>
          </li>
        ))}
      </ul>
      <div className='flex flex-col gap-2 sm:flex-row sm:justify-end'>
        <Button type='button' variant='outline' className='min-h-11 sm:min-h-0' onClick={onCancel}>
          {t('tenants.similar.cancel')}
        </Button>
        <Button type='button' className='min-h-11 sm:min-h-0' disabled={isPending} onClick={onConfirm}>
          {t('tenants.similar.confirm')}
        </Button>
      </div>
    </div>
  )
}
