import { useTranslation } from 'react-i18next'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { PlateConflict } from '@/api/vehicle-plate-conflict'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'

type Props = {
    conflict: PlateConflict | null
    /** Label of the "go ahead anyway" action: save on edit, create otherwise. */
    isEdit: boolean
    onOpen: () => void
    onConfirm: () => void
    onDismiss?: () => void
}

/** Plate already on another vehicle: names it and offers to open it or to go ahead anyway. */
export function VehiclePlateConflictNotice({ conflict, isEdit, onOpen, onConfirm, onDismiss }: Props) {
    const { t } = useTranslation(['vehicles', 'common'])
    if (!conflict) return null
    const vehicle = `${conflict.make} ${conflict.model}`.trim()
    const message = conflict.customerName
        ? t('vehicles:plateConflict.messageWithCustomer', { vehicle, customer: conflict.customerName })
        : t('vehicles:plateConflict.message', { vehicle })
    return (
        <Alert data-testid="vehicle-plate-conflict" className={`space-y-3 ${PHONE_TOUCH_CONTROLS}`}>
            <p>{message}</p>
            <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onOpen}>
                    {t('vehicles:plateConflict.open')}
                </Button>
                <Button type="button" size="sm" onClick={onConfirm}>
                    {isEdit ? t('vehicles:plateConflict.saveAnyway') : t('vehicles:plateConflict.createAnyway')}
                </Button>
                {onDismiss ? (
                    <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
                        {t('common:actions.cancel')}
                    </Button>
                ) : null}
            </div>
        </Alert>
    )
}
