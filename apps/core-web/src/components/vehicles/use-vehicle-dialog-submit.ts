import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateVehicle, useUpdateVehicle } from '@/api/vehicles'
import type { components } from '@/api/generated/openapi'
import type { Vehicle } from '@/api/types'
import { normalizeVin } from './vehicle-vin'
import { isVinShownAtField } from './vehicle-vin-duplicate'

type CreateVehicleDto = components['schemas']['CreateVehicleDto']

/** A refused save the VIN field names: the error and the VIN that was sent. */
export type VinRefusal = { error: unknown; vin: string }

type Options = {
    vehicleId?: string
    isOpen: boolean
    /** Called with the saved vehicle once the server confirmed the create, before the dialog closes. */
    onSaved?: (vehicle: Vehicle) => void
    /** The caller shows its own created toast (e.g. with Open), so the plain one stays away. */
    ownCreatedToast?: boolean
    /** Closes the dialog and clears the form. */
    finish: () => void
}

/**
 * Submit flow of the vehicle dialog: create and edit wait for the server. A refusal keeps the dialog open with every
 * entry; a taken or invalid VIN is named at the VIN field, any other refusal gets a short toast.
 */
export function useVehicleDialogSubmit({ vehicleId, isOpen, onSaved, ownCreatedToast, finish }: Options) {
    const { t } = useTranslation('vehicles')
    const createMutation = useCreateVehicle()
    const updateMutation = useUpdateVehicle()
    const inFlight = useRef(false)
    const isOpenRef = useRef(isOpen)
    const [vinRefusal, setVinRefusal] = useState<VinRefusal | null>(null)

    useEffect(() => {
        isOpenRef.current = isOpen
        if (!isOpen) setVinRefusal(null)
    }, [isOpen])

    /** A non-blocking hint of the server, shown after the save went through. */
    const showHints = (saved: unknown) => {
        const warnings = (saved as { warnings?: string[] } | undefined)?.warnings
        if (warnings?.includes('FIRST_REGISTRATION_BEFORE_PRODUCTION_YEAR')) {
            toast.warning(t('dialog.firstRegistrationBeforeYear'))
        }
    }

    const save = async (payload: CreateVehicleDto) => {
        if (vehicleId) {
            const updated = await updateMutation.mutateAsync({ id: vehicleId, data: payload })
            toast.success(t('dialog.updated'))
            showHints(updated)
            return
        }
        const created = await createMutation.mutateAsync(payload)
        if (!ownCreatedToast) toast.success(t('dialog.created'))
        showHints(created)
        onSaved?.(created as Vehicle)
    }

    const submit = async (payload: CreateVehicleDto) => {
        if (inFlight.current) return
        inFlight.current = true
        setVinRefusal(null)
        try {
            await save(payload)
            finish()
        } catch (error) {
            // An answer that arrives after the dialog was closed must not resurface on the next opening.
            if (!isOpenRef.current) return
            if (isVinShownAtField(error)) setVinRefusal({ error, vin: normalizeVin(payload.vin) })
            else toast.error(t('dialog.saveFailed'))
        } finally {
            inFlight.current = false
        }
    }

    return { submit, vinRefusal, isPending: createMutation.isPending || updateMutation.isPending }
}
