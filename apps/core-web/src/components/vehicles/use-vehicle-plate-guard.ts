import type { UseFormReturn } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { usePlateConflict } from './use-plate-conflict'

type Options<T extends { plate?: string | null }> = {
    form: UseFormReturn<T>
    vehicle?: { id: string; plate?: string | null }
    submitVehicle: (data: T) => unknown
    closeDialog: () => void
}

/** Plate duplicate guard of the vehicle dialog (AUT-1748): submit stops once on a hit; the notice offers open or go ahead. */
export function useVehiclePlateGuard<T extends { plate?: string | null }>({ form, vehicle, submitVehicle, closeDialog }: Options<T>) {
    const navigate = useNavigate()
    const plateConflict = usePlateConflict({ excludeVehicleId: vehicle?.id, originalPlate: vehicle?.plate })

    const guardedSubmit = async (data: T) => {
        if (await plateConflict.check(data.plate)) return
        await submitVehicle(data)
    }
    const openConflicting = () => {
        const id = plateConflict.conflict?.id
        closeDialog()
        if (id) navigate(`/vehicles/${id}`)
    }
    const confirmAnyway = () => {
        plateConflict.acknowledge(form.getValues().plate)
        void form.handleSubmit(submitVehicle)()
    }
    return { plateConflict, guardedSubmit, openConflicting, confirmAnyway }
}
