import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { UserPlus } from 'lucide-react'
import type { Customer } from '@/api/types'
import { useQueryClient } from '@tanstack/react-query'
import { useUpdateVehicle } from '@/api/vehicles'
import { workshopKeys } from '@/api/workshop'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { NewHolderParties } from '@/pages/vehicles/NewHolderParties'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'

/** Assigning needs the vehicle write and the customer search. */
export function useCanAssignIntakeOwner(): boolean {
  const access = useAccess()
  return can(access, 'vehicle.update') && can(access, 'customer.read')
}

export type IntakeOwnerlessVehicle = { id: string, description: string }

/** "Kein Halter hinterlegt" with the action to assign one, instead of a dead "Annehmen". */
export function IntakeNoOwnerHint({ canAssign, onAssign }: { canAssign: boolean, onAssign: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2" data-testid="intake-no-owner">
      <span className="text-sm font-medium text-warning">{t('intakeDashboard.noOwner')}</span>
      {canAssign && (
        <Button size="sm" variant="outline" className="max-md:min-h-11" data-action-id={ENTITY_ACTION_IDS.vehicleChangeCustomer} onClick={onAssign}>
          <UserPlus className="mr-2 h-3 w-3" /> {t('intakeDashboard.assignOwner')}
        </Button>
      )}
    </div>
  )
}

interface IntakeAssignOwnerDialogProps {
  vehicle: IntakeOwnerlessVehicle | null
  onClose: () => void
  /** The owner is saved: the service dialog opens for this vehicle right away. */
  onAssigned: (vehicle: IntakeOwnerlessVehicle, customerId: string, customer: Customer) => void
}

/** Customer search for a vehicle without holder; saving assigns the holder (valid from today). */
function IntakeAssignOwnerDialog({ vehicle, onClose, onAssigned }: IntakeAssignOwnerDialogProps) {
  const { t } = useTranslation('workshop')
  const updateVehicle = useUpdateVehicle()
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<Customer | null>(null)
  const [keepIds, setKeepIds] = useState<string[]>([])

  const reset = () => {
    setSelected(null)
    setKeepIds([])
  }
  const close = () => {
    reset()
    onClose()
  }
  const save = async () => {
    if (!vehicle || !selected) return
    try {
      await updateVehicle.mutateAsync({ id: vehicle.id, data: { customer_id: selected.id, ...(keepIds.length > 0 ? { keep_party_ids: keepIds } : {}) } })
      void queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'search'] })
      toast.success(t('intakeDashboard.ownerAssigned'))
      onAssigned(vehicle, selected.id, selected)
      reset()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('intakeDashboard.ownerAssignFailed')))
    }
  }

  return (
    <Dialog open={vehicle !== null} onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle id="intake-assign-owner-title">{t('intakeDashboard.assignOwnerTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {vehicle && <p className="text-sm text-muted-foreground">{vehicle.description}</p>}
          <CustomerSearch value={selected} onChange={setSelected} labelledBy="intake-assign-owner-title" />
          {vehicle && selected && <NewHolderParties vehicleId={vehicle.id} keepIds={keepIds} onKeepChange={setKeepIds} />}
          <DialogFooter className="flex-row flex-wrap justify-end gap-2">
            <Button variant="outline" className="min-h-11" onClick={close}>{t('intakeDashboard.cancel')}</Button>
            <Button className="min-h-11" onClick={() => void save()} disabled={!selected || updateVehicle.isPending}>
              {t('intakeDashboard.assignAndStart')}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Prefilled vehicle (Strg+K, `?vehicleId=`) without holder: the reason and the action instead of an empty page. */
export function IntakePrefillNoOwner({ vehicle, canAssign, onAssign }: { vehicle: IntakeOwnerlessVehicle | null, canAssign: boolean, onAssign: (vehicle: IntakeOwnerlessVehicle) => void }) {
  if (!vehicle) return null
  return (
    <Card data-testid="intake-prefill-no-owner">
      <CardContent className="p-4">
        <div className="font-bold">{vehicle.description}</div>
        <IntakeNoOwnerHint canAssign={canAssign} onAssign={() => onAssign(vehicle)} />
      </CardContent>
    </Card>
  )
}

/** Dialog state of "Kunde zuordnen": after saving, the service dialog opens for the vehicle. */
export function useIntakeAssignOwner(
  startService: (vehicle: { id: string, description: string, customerId: string, customer: Customer }) => void,
): { openAssign: (vehicle: IntakeOwnerlessVehicle) => void, assignDialog: ReactElement } {
  const [vehicle, setVehicle] = useState<IntakeOwnerlessVehicle | null>(null)
  const assignDialog = (
    <IntakeAssignOwnerDialog
      vehicle={vehicle}
      onClose={() => setVehicle(null)}
      onAssigned={(assigned, customerId, customer) => {
        setVehicle(null)
        startService({ ...assigned, customerId, customer })
      }}
    />
  )
  return { openAssign: setVehicle, assignDialog }
}
