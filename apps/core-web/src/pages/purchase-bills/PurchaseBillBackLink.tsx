import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { usePayablesOrigin } from './usePayablesOrigin'

/** Back to the list the bill was opened from, with its filter; the bill list for a direct visit. */
export function PurchaseBillBackLink() {
    const { t } = useTranslation('finance')
    const origin = usePayablesOrigin()
    return (
        <Button variant="outline" className="max-md:min-h-11" asChild>
            <Link to={origin ? `${origin.path}${origin.search}` : APP_ROUTE_PATHS.purchaseBills}>
                <ArrowLeft className="h-4 w-4 mr-2" />
                {t(origin ? 'actions.backToPayables' : 'actions.backToBills')}
            </Link>
        </Button>
    )
}
