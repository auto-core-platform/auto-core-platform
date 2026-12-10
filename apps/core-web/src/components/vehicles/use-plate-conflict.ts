import { useCallback, useRef, useState } from 'react'
import { findPlateConflict, type PlateConflict } from '@/api/vehicle-plate-conflict'
import { normalizePlate } from './vehicle-plate'

/**
 * Plate duplicate hint (AUT-1748). `check` returns the conflicting vehicle unless the plate is empty, unchanged
 * from `originalPlate`, or the user already chose to go ahead with exactly this plate.
 */
export function usePlateConflict(options: { excludeVehicleId?: string; originalPlate?: string | null }) {
    const { excludeVehicleId, originalPlate } = options
    const [conflict, setConflict] = useState<PlateConflict | null>(null)
    const acknowledged = useRef<string | null>(null)
    const latest = useRef(0)

    const clear = useCallback(() => {
        acknowledged.current = null
        latest.current += 1
        setConflict(null)
    }, [])

    const check = useCallback(async (plate: string | null | undefined): Promise<PlateConflict | null> => {
        const key = normalizePlate(plate)
        const ticket = ++latest.current
        if (!key || key === normalizePlate(originalPlate) || acknowledged.current === key) {
            setConflict(null)
            return null
        }
        const found = await findPlateConflict(key, excludeVehicleId)
        if (ticket !== latest.current) return found
        setConflict(found)
        return found
    }, [excludeVehicleId, originalPlate])

    /** The user chose to keep this plate; the hint stays away until the plate changes or the form closes. */
    const acknowledge = useCallback((plate: string | null | undefined) => {
        clear()
        acknowledged.current = normalizePlate(plate)
    }, [clear])

    return { conflict, check, clear, acknowledge }
}
