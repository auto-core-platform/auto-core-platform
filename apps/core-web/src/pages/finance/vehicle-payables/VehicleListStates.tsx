import { useTranslation } from 'react-i18next'
import { getErrorMessage } from '@/lib/error-utils'

/** Error, loading and empty line of the vehicle payable lists. */
export function VehicleListStates({ error, isPending, isEmpty, empty }: { error: unknown; isPending: boolean; isEmpty: boolean; empty: string }) {
    const { t } = useTranslation('finance')
    if (error) return <p role="alert" className="text-sm text-destructive">{getErrorMessage(error)}</p>
    if (isPending) return <p className="text-sm text-muted-foreground">{t('vehiclePayables.loading')}</p>
    return isEmpty ? <p className="rounded-lg border p-4 text-sm text-muted-foreground">{empty}</p> : null
}
