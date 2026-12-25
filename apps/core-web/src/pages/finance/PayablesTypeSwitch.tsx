import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'

/** Supplier bills or vehicle purchases (AUT-4417). */
export function PayablesTypeSwitch({ vehicle }: { vehicle: boolean }) {
    const { t } = useTranslation('finance')
    return (
        <nav className="mb-3 flex flex-wrap items-center gap-2" aria-label={t('vehiclePayables.typeLabel')}>
            <Button asChild variant={vehicle ? 'outline' : 'default'} className="min-h-11">
                <Link to="?" aria-current={vehicle ? undefined : 'page'}>{t('vehiclePayables.billsType')}</Link>
            </Button>
            <Button asChild variant={vehicle ? 'default' : 'outline'} className="min-h-11">
                <Link to="?type=vehicle" aria-current={vehicle ? 'page' : undefined}>{t('vehiclePayables.type')}</Link>
            </Button>
        </nav>
    )
}
