import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCustomerPageActions, customerServiceVehicleActionId } from '@/features/actions/customer-vehicle-page-actions'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { ACTION_DIALOG_SEARCH_PARAM, useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useAccess } from '@/access/use-access'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { VehicleDialog } from '@/components/vehicles/VehicleDialog'
import { customerKeys } from '@/api/customers'
import type { Customer, Vehicle } from '@/api/types'

type CustomerStartServiceProps = {
  customer: Customer
  vehicles: Vehicle[]
}

/** "Start service" button plus the vehicle picker and the service dialog it opens. */
export function CustomerStartService({ customer, vehicles }: CustomerStartServiceProps) {
  const customerId = customer.id
  const queryClient = useQueryClient()
  const { t } = useTranslation('customers')
  const actions = createCustomerPageActions(t)
  const actionNavigation = useRecordActionNavigation()
  const [vehiclePickerOpen, setVehiclePickerOpen] = useState(false)
  const [vehicleDialogOpen, setVehicleDialogOpen] = useState(false)
  const startServiceAfterCreate = useRef(false)
  const [selectedWorkshopVehicle, setSelectedWorkshopVehicle] = useState<Vehicle | null>(null)
  const access = useAccess()
  const notAvailable = t('detail.notAvailable')

  const handleCreateWorkshopOrder = () => {
    if (vehicles.length === 0) {
      if (!actions.addVehicle.isAllowed(access)) {
        toast.error(t('detail.noVehicleForService'))
        return
      }
      startServiceAfterCreate.current = true
      setVehicleDialogOpen(true)
      return
    }

    if (vehicles.length === 1) {
      setSelectedWorkshopVehicle(vehicles[0])
      return
    }

    setVehiclePickerOpen(true)
  }

  useActionParamOpen(ENTITY_ACTION_IDS.customerAddVehicle, () => {
    if (!actions.addVehicle.isAllowed(access)) return
    startServiceAfterCreate.current = false
    setVehicleDialogOpen(true)
  })

  const handleVehicleSaved = (vehicle: Vehicle) => {
    void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) })
    if (startServiceAfterCreate.current) setSelectedWorkshopVehicle(vehicle)
  }

  const vehicleActions = vehicles.map((vehicle) => customerServiceVehicleActionId(vehicle.id))
  useActionParamOpen([ENTITY_ACTION_IDS.customerStartService, ...vehicleActions], () => {
    if (!actions.startService.isAllowed(access)) return
    const actionId = new URLSearchParams(actionNavigation.location.search).get(ACTION_DIALOG_SEARCH_PARAM)
    const selected = vehicles.find((vehicle) => customerServiceVehicleActionId(vehicle.id) === actionId)
    if (selected) {
      setSelectedWorkshopVehicle(selected)
    } else {
      handleCreateWorkshopOrder()
    }
  })

  return (
    <>
      <RegistryActionButton variant='default' className='max-sm:min-h-11' action={actions.startService} record={{ id: customerId }} runContext={actionNavigation} access={access} />

      <VehicleDialog
        open={vehicleDialogOpen}
        onOpenChange={setVehicleDialogOpen}
        defaultCustomer={customer}
        onSaved={handleVehicleSaved}
      />

      <Dialog open={vehiclePickerOpen} onOpenChange={setVehiclePickerOpen}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('detail.selectVehicleTitle')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-2 max-h-80 overflow-auto'>
            {vehicles.map((vehicle) => (
              <button
                key={vehicle.id}
                type='button'
                className='w-full rounded-lg border px-3 py-2 text-left hover:bg-accent'
                aria-label={t('detail.aria.selectVehicle', {
                  description: formatVehicleLabel(vehicle),
                  vin: vehicle.vin || notAvailable,
                  plate: vehicle.plate || notAvailable,
                })}
                onClick={() => {
                  setVehiclePickerOpen(false)
                  setSelectedWorkshopVehicle(vehicle)
                }}
              >
                <div className='font-medium'>
                  {formatVehicleLabel(vehicle)}
                </div>
                <div className='text-xs text-muted-foreground'>
                  {t('detail.vehicleSummary', {
                    vin: vehicle.vin || notAvailable,
                    plate: vehicle.plate || notAvailable,
                  })}
                </div>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {selectedWorkshopVehicle && (
        <WorkshopOrderIntakeDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setSelectedWorkshopVehicle(null)
            }
          }}
          initialVehicleId={selectedWorkshopVehicle.id}
        />
      )}
    </>
  )
}
