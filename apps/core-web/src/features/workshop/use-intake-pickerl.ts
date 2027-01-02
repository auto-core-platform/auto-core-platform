import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { isHuAuDue } from '@/lib/i18n/inspection-wording'
import { useAccess } from '@/access/use-access'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { useVehicle } from '@/api/vehicles'
import type { Vehicle } from '@/api/types'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import type { IntakeTab } from './intake-form'
import { intakePickerlMonth } from './pickerl-due-notice'

type IntakePickerlContext = {
  tab: IntakeTab
  /** The §57a intake creates the task anyway. */
  pickerlMode: boolean
  vehicle: { id: string } | null | undefined
}

/** A vehicle that is only being registered has no due date yet. */
function offeredVehicleId({ tab, pickerlMode, vehicle }: IntakePickerlContext): string {
  if (pickerlMode || tab === 'new-vehicle') return ''
  return vehicle?.id ?? ''
}

/** The due §57a of the vehicle being taken in, with the "do it now" tick. */
export function useIntakePickerl(context: IntakePickerlContext) {
  const vehicleId = offeredVehicleId(context)
  const { t } = useTranslation('workshop')
  const available = selectEffectiveCapabilities(useAuthSession().data)?.pickerl57a === true
  // Same roles as the server's §57a order check (OWNER, ADMIN, SALES).
  const canAdd = canRecordVehicleInspection(useAccess())
  const vehicle = useVehicle<Vehicle>(available ? vehicleId : '').data
  const [tickedFor, setTickedFor] = useState('')

  // HU/AU is only named on the hit card: there is no §57a task to add (AUT-4309).
  const month = available && vehicle?.id === vehicleId && !isHuAuDue(vehicle.pickerl_due) ? intakePickerlMonth(vehicle.pickerl_due) : null
  const checked = month !== null && canAdd && tickedFor === vehicleId

  return {
    notice: { month, canAdd, checked, onChange: (next: boolean) => setTickedFor(next ? vehicleId : '') },
    payload: checked ? { createPickerlTask: true, pickerlWithIntake: true } : {},
    /** The server adds no second §57a task; say so when the ticked one was left out. */
    report: (order: { tasks?: ReadonlyArray<{ is_pickerl?: boolean }> }) => {
      if (checked && order.tasks && !order.tasks.some((task) => task.is_pickerl)) {
        toast.info(t('orderIntake.pickerlDue.alreadyOpen'))
      }
    },
    reset: () => setTickedFor(''),
  }
}
