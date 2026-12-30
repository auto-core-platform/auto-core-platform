import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useUpdateLoanerVehicle,
  type LoanerBooking,
  type LoanerVehicle,
} from '@/api/loaner-vehicles'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { LoanerVehicleDialogMode } from '@/features/actions/loaner-actions'
import { LoanerAddChargesDialog } from './LoanerAddChargesDialog'
import { LoanerReturnCorrectionDialog } from './LoanerReturnCorrectionDialog'
import { LoanerVehicleEditDialog } from './LoanerVehicleEditDialog'
import { LoanerVehicleStatusDialog } from './LoanerVehicleStatusDialog'

type VehicleDialogState = { mode: LoanerVehicleDialogMode; vehicleId: string }

type StatusMode = Exclude<LoanerVehicleDialogMode, 'edit' | 'correctReturn' | 'addCharges'>

const isStatusMode = (mode: LoanerVehicleDialogMode): mode is StatusMode =>
  mode !== 'edit' && mode !== 'correctReturn' && mode !== 'addCharges'

/** State of the fleet maintenance: the "show retired" filter and the open edit/workshop/retire/remove dialog. */
export function useLoanerFleetManagement() {
  const [showInactive, setShowInactive] = useState(false)
  const [dialog, setDialog] = useState<VehicleDialogState | null>(null)
  const updateVehicle = useUpdateLoanerVehicle()
  const fleetOptions = useMemo(() => (showInactive ? { includeInactive: true } : undefined), [showInactive])

  return {
    fleetOptions,
    showInactive,
    setShowInactive,
    dialog,
    closeDialog: () => setDialog(null),
    openVehicleDialog: (mode: LoanerVehicleDialogMode, vehicleId: string) => setDialog({ mode, vehicleId }),
    updateVehicle: updateVehicle.mutateAsync,
  }
}

/** "Show retired" switch above the fleet table. */
export function LoanerInactiveFilter({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <Label className='flex min-h-11 items-center gap-2 text-sm'>
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {t('loaner.manage.showInactive')}
    </Label>
  )
}

/** The dialog of the open fleet action; the workshop, retire and remove dialogs list the vehicle's bookings. */
export function LoanerFleetDialogs({
  dialog,
  fleet,
  bookings,
  onClose,
}: {
  dialog: VehicleDialogState | null
  fleet: { data: LoanerVehicle[] } | undefined
  bookings: { data: LoanerBooking[] } | undefined
  onClose: () => void
}) {
  const vehicle = (fleet?.data ?? []).find((candidate) => candidate.id === dialog?.vehicleId) ?? null
  const vehicleBookings = (bookings?.data ?? []).filter((booking) => booking.loanerVehicleId === dialog?.vehicleId)
  return (
    <>
      <LoanerVehicleEditDialog vehicle={dialog?.mode === 'edit' ? vehicle : null} onClose={onClose} />
      {dialog?.mode === 'correctReturn' ? (
        <LoanerReturnCorrectionDialog vehicleId={dialog.vehicleId} onClose={onClose} />
      ) : null}
      {dialog?.mode === 'addCharges' ? (
        <LoanerAddChargesDialog vehicleId={dialog.vehicleId} onClose={onClose} />
      ) : null}
      {dialog && isStatusMode(dialog.mode) ? (
        <LoanerVehicleStatusDialog vehicle={vehicle} mode={dialog.mode} bookings={vehicleBookings} onClose={onClose} />
      ) : null}
    </>
  )
}
