import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

/** Previous/next buttons with "Page X of Y" for a server-paged list that is not a DataTable. */
export function PageNav({
  page,
  pageCount,
  onPage,
}: {
  page: number
  pageCount: number
  onPage: (page: number) => void
}) {
  const { t } = useTranslation('common')
  return (
    <div className='flex items-center gap-2'>
      <Button variant='outline' size='sm' className='max-sm:min-h-11' disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('dataTable.previous')}
      </Button>
      <span className='text-sm'>
        {t('dataTable.page')} {page} {t('dataTable.of')} {pageCount}
      </span>
      <Button variant='outline' size='sm' className='max-sm:min-h-11' disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
        {t('dataTable.next')}
      </Button>
    </div>
  )
}
