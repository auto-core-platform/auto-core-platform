import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/button'
import { InfoHint } from '../ui/info-hint'
import { getErrorBody, getErrorCode } from '../../lib/error-utils'

const VEHICLE_ALREADY_EXISTS_CODE = 'VEHICLE_ALREADY_EXISTS'

export interface ExistingVehicle {
    vehicleId: string
    plate: string
    make: string
    model: string
    ownerName: string
    ownerCustomerId: string
}

/** The vehicle a 409 VEHICLE_ALREADY_EXISTS names, or null for any other error. */
export function parseExistingVehicle(error: unknown): ExistingVehicle | null {
    if (getErrorCode(error) !== VEHICLE_ALREADY_EXISTS_CODE) return null
    const body = getErrorBody(error) as Record<string, unknown> | undefined
    const text = (key: string) => (typeof body?.[key] === 'string' ? (body[key] as string) : '')
    const vehicleId = text('vehicleId')
    if (!vehicleId) return null
    return {
        vehicleId,
        plate: text('plate'),
        make: text('make'),
        model: text('model'),
        ownerName: text('ownerName'),
        ownerCustomerId: text('ownerCustomerId'),
    }
}

interface Props {
    vehicle: ExistingVehicle
    pending: boolean
    onUse: () => void
    onChangeOwner: () => void
}

export function QuickRegisterExistingVehicle({ vehicle, pending, onUse, onChangeOwner }: Props) {
    const { t } = useTranslation('workshop')
    const canUse = vehicle.ownerCustomerId !== ''
    const panelRef = useRef<HTMLElement>(null)
    // The form is long: bring the panel into view (and to screen readers) when it appears.
    useEffect(() => {
        panelRef.current?.focus()
    }, [])
    return (
        <section
            ref={panelRef}
            tabIndex={-1}
            role="alert"
            data-testid="quick-register-existing"
            className="space-y-3 rounded-md outline-none border border-border bg-muted p-3"
        >
            <div className="flex items-center gap-1">
                <h3 className="text-sm font-semibold">{t('quickRegister.existingTitle')}</h3>
                <InfoHint label={t('quickRegister.existingHintLabel')}>{t('quickRegister.existingHint')}</InfoHint>
            </div>
            <dl className="text-sm">
                <dt className="sr-only">{t('quickRegister.existingVehicle')}</dt>
                <dd className="font-medium">{`${vehicle.make} ${vehicle.model}, ${vehicle.plate}`}</dd>
                <dt className="sr-only">{t('quickRegister.existingOwner')}</dt>
                <dd>{t('quickRegister.existingOwnerLine', { name: vehicle.ownerName || '–' })}</dd>
            </dl>
            <div className="flex flex-col gap-2 sm:flex-row">
                {canUse && (
                    <Button type="button" className="max-md:min-h-11" onClick={onUse} disabled={pending}>
                        {t('quickRegister.useExisting')}
                    </Button>
                )}
                <Button type="button" variant="outline" className="max-md:min-h-11" onClick={onChangeOwner} disabled={pending}>
                    {t('quickRegister.changeOwner')}
                </Button>
            </div>
        </section>
    )
}
