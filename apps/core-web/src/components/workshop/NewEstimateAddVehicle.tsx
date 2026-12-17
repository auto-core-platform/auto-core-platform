import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import { customerKeys, useCustomer } from '@/api/customers'
import type { Customer, Vehicle } from '@/api/types'
import { VehicleDialog } from '@/components/vehicles/VehicleDialog'
import { Button } from '@/components/ui/button'
import { canCreateVehicle } from '@/features/actions/action-role-predicates'

type NewEstimateAddVehicleProps = {
  customerId: string
  onCreated: (vehicleId: string) => void
}

/** Next step for a customer without vehicle: creates one for exactly this customer and hands its id back. */
export function NewEstimateAddVehicle({ customerId, onCreated }: NewEstimateAddVehicleProps) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const customer = useCustomer<Customer>(customerId)

  if (!canCreateVehicle(access) || !customer.data) return null

  const handleSaved = (vehicle: Vehicle) => {
    void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) })
    onCreated(vehicle.id)
  }

  return (
    <>
      <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {t('estimateQuote.addVehicle')}
      </Button>
      <VehicleDialog open={open} onOpenChange={setOpen} defaultCustomer={customer.data} onSaved={handleSaved} />
    </>
  )
}
