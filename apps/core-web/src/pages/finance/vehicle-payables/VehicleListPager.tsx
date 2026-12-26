import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

/** Page buttons of the vehicle payable lists; hidden for a single page. */
export function VehicleListPager({ page, pageCount = 0, onPage }: { page: number; pageCount?: number; onPage: (page: number) => void }) {
    const { t } = useTranslation('finance')
    if (pageCount <= 1) return null
    return (
        <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" disabled={page <= 1} onClick={() => onPage(page - 1)}>
                {t('vehiclePayables.prev')}
            </Button>
            <span className="text-sm tabular-nums">{t('vehiclePayables.page', { page, pages: pageCount })}</span>
            <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
                {t('vehiclePayables.next')}
            </Button>
        </div>
    )
}
