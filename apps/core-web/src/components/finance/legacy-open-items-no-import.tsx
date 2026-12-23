import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'

const IMPORT_PATH = '/settings/data-import?entity=LEGACY_OPEN_ITEM'

/** No snapshot yet: whoever may import is led to the wizard, everyone else to an admin. */
export function LegacyOpenItemsNoImport() {
  const { t } = useTranslation('finance')
  const access = useAccess()
  if (!access.ready) return null
  if (!can(access, 'import.create')) {
    return <p className='text-sm text-muted-foreground'>{t('legacyOpenItems.askAdmin')}</p>
  }
  return (
    <div className='flex flex-col items-start gap-2'>
      <p className='text-sm text-muted-foreground'>{t('legacyOpenItems.noImport')}</p>
      <Button asChild className='min-h-11'>
        <Link to={IMPORT_PATH}>{t('legacyOpenItems.importAction')}</Link>
      </Button>
    </div>
  )
}
