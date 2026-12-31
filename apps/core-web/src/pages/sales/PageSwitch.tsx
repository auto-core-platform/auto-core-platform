import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

type Props = { page: number; pageCount: number; disabled?: boolean; onPage: (page: number) => void }

/** Buttons for the previous and the next page of a list; hidden for a single page. */
export function PageSwitch({ page, pageCount, disabled = false, onPage }: Props) {
  const { t } = useTranslation(['sales', 'common'])
  if (pageCount <= 1) return null
  return (
    <div className="flex items-center justify-between gap-2">
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
        {t('common:dataTable.previous')}
      </Button>
      <span className="text-sm tabular-nums">{t('invoices.collective.overview.page', { page, pages: pageCount })}</span>
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" disabled={disabled || page >= pageCount} onClick={() => onPage(page + 1)}>
        {t('common:dataTable.next')}
      </Button>
    </div>
  )
}
