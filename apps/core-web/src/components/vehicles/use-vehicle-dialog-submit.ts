import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getErrorMessage, normalizeApiError } from '@/api/api-error'
import { requestVehicleJson, useCreateVehicle, useUpdateVehicle } from '@/api/vehicles'
import type { components } from '@/api/generated/openapi'
import type { Customer, Vehicle } from '@/api/types'
import { normalizeVin } from './vehicle-vin'
import { isVinShownAtField } from './vehicle-vin-duplicate'
import {
    buildVehicleEdit,
    findFieldConflicts,
    rebaseVehicle,
    type EditedVehicle,
    type VehicleFieldConflict,
} from './vehicle-edit-payload'
import type { VehicleConflictState } from './VehicleFieldConflictNotice'

type CreateVehicleDto = components['schemas']['CreateVehicleDto']
type UpdateVehicleDto = components['schemas']['UpdateVehicleDto']

const FIELD_CONFLICT_CODE = 'VEHICLE_FIELD_CONFLICT'

/** A refused save the VIN field names: the error and the VIN that was sent. */
export type VinRefusal = { error: unknown; vin: string }

type Options = {
    vehicleId?: string
    /** Edit: the vehicle the form was filled from; only differences to it are sent. */
    baseRef?: RefObject<EditedVehicle | undefined>
    /** Another person set the owner meanwhile: the caller takes theirs over and returns the one it had picked. */
    onOwnerConflict?: (current: EditedVehicle) => Customer | null
    isOpen: boolean
    /** Called with the saved vehicle once the server confirmed the create, before the dialog closes. */
    onSaved?: (vehicle: Vehicle) => void
    /** The caller shows its own created toast (e.g. with Open), so the plain one stays away. */
    ownCreatedToast?: boolean
    /** Closes the dialog and clears the form. */
    finish: () => void
}

/** The changed fields of an edit (null: none); undefined on create. The kept parties go with a new owner only. */
const editFor = (payload: CreateVehicleDto, base: EditedVehicle | undefined, keepIds: string[]) => {
    if (!base) return undefined
    const edit = buildVehicleEdit(payload, base)
    return edit?.customer_id && keepIds.length > 0 ? { ...edit, keep_party_ids: keepIds } : edit
}

/** Reads past the query cache, so the open form keeps what was typed. */
const readStoredVehicle = (vehicleId = '') =>
    requestVehicleJson<EditedVehicle>(`/api/vehicles/${encodeURIComponent(vehicleId)}`, {}, 'Failed to fetch vehicle').catch(
        () => undefined,
    )

/**
 * Submit flow of the vehicle dialog: create and edit wait for the server. A refusal keeps the dialog open with every
 * entry; a taken or invalid VIN is named at the VIN field, any other refusal gets a short toast.
 */
export function useVehicleDialogSubmit({ vehicleId, baseRef, onOwnerConflict, isOpen, onSaved, ownCreatedToast, finish }: Options) {
    const { t } = useTranslation('vehicles')
    const createMutation = useCreateVehicle()
    const updateMutation = useUpdateVehicle()
    const inFlight = useRef(false)
    const isOpenRef = useRef(isOpen)
    /** Counts closings, so an answer is only shown in the opening that sent the request. */
    const openingRef = useRef(0)
    const [vinRefusal, setVinRefusal] = useState<VinRefusal | null>(null)
    const [conflict, setConflict] = useState<VehicleConflictState | null>(null)
    const [isReadingStored, setIsReadingStored] = useState(false)

    useEffect(() => {
        isOpenRef.current = isOpen
        if (isOpen) return
        openingRef.current += 1
        setVinRefusal(null)
        setConflict(null)
    }, [isOpen])

    /** A non-blocking hint of the server, shown after the save went through. */
    const showHints = (saved: unknown) => {
        const warnings = (saved as { warnings?: string[] } | undefined)?.warnings
        if (warnings?.includes('FIRST_REGISTRATION_BEFORE_PRODUCTION_YEAR')) {
            toast.warning(t('dialog.firstRegistrationBeforeYear'))
        }
    }

    const save = async (payload: CreateVehicleDto, edit: UpdateVehicleDto | undefined) => {
        if (vehicleId) {
            const updated = await updateMutation.mutateAsync({ id: vehicleId, data: edit ?? payload })
            toast.success(t('dialog.updated'))
            showHints(updated)
            return
        }
        const created = await createMutation.mutateAsync(payload)
        if (!ownCreatedToast) toast.success(t('dialog.created'))
        showHints(created)
        onSaved?.(created as Vehicle)
    }

    /** Takes the stored values of the conflicting fields into the base; a picked owner is replaced by theirs. */
    const acceptStored = (current: EditedVehicle, rows: VehicleFieldConflict[]) => {
        if (baseRef?.current) baseRef.current = rebaseVehicle(baseRef.current, current, rows)
        if (!rows.some((row) => row.field === 'customer_id')) return rows
        const picked = onOwnerConflict?.(current) ?? null
        return rows.map((row) =>
            row.field === 'customer_id' ? { ...row, mine: picked, theirs: current.customer ?? null } : row,
        )
    }

    const showConflict = async (error: unknown, edit: UpdateVehicleDto, isStale: () => boolean) => {
        setIsReadingStored(true)
        const current = await readStoredVehicle(vehicleId)
        setIsReadingStored(false)
        if (isStale()) return
        const rows = current ? acceptStored(current, findFieldConflicts(edit, current)) : []
        setConflict({ message: getErrorMessage(error), rows })
    }

    const showRefusal = async (
        error: unknown,
        payload: CreateVehicleDto,
        edit: UpdateVehicleDto | undefined,
        opening: number,
    ) => {
        // An answer that arrives after the dialog was closed must not resurface, not even once it is open again.
        const isStale = () => !isOpenRef.current || openingRef.current !== opening
        if (isStale()) return
        if (edit && normalizeApiError(error)?.code === FIELD_CONFLICT_CODE) await showConflict(error, edit, isStale)
        else if (isVinShownAtField(error)) setVinRefusal({ error, vin: normalizeVin(payload.vin) })
        else toast.error(t('dialog.saveFailed'))
    }

    const submit = async (payload: CreateVehicleDto, keepIds: string[] = []) => {
        if (inFlight.current) return
        const edit = editFor(payload, baseRef?.current, keepIds)
        if (edit === null) return finish()
        inFlight.current = true
        const opening = openingRef.current
        setVinRefusal(null)
        setConflict(null)
        try {
            await save(payload, edit)
            finish()
        } catch (error) {
            await showRefusal(error, payload, edit, opening)
        } finally {
            inFlight.current = false
        }
    }

    return { submit, vinRefusal, conflict, isPending: createMutation.isPending || updateMutation.isPending || isReadingStored }
}
