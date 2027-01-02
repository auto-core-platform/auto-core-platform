import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

/** A 409: somebody else saved in between. The input stays; reloading puts it on top of the current state. */
export function ConflictHint({ onReload, isReloading }: { onReload: () => void; isReloading: boolean }) {
  const { t } = useTranslation('settings')
  return (
    <div role='alert' className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 p-3'>
      <p className='text-sm'>{t('team.roles.conflict')}</p>
      <Button type='button' variant='outline' className='min-h-11' onClick={onReload} disabled={isReloading}>
        {t('team.roles.reload')}
      </Button>
    </div>
  )
}
