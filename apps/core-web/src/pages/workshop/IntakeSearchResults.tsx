import { useTranslation } from 'react-i18next'
import type { WorkshopSearchResponse } from '@/api/types'
import { IntakeCustomerCard } from './IntakeCustomerCard'
import { IntakeVehicleCard } from './IntakeVehicleCard'
import { useOverdueCustomers } from '@/components/customers/use-overdue-customers'
import type { IntakeOwnerlessVehicle } from './IntakeAssignOwner'

export interface IntakeSearchResultsProps {
  results: WorkshopSearchResponse['data']
  canRegister: boolean
  canCreateOrder: boolean
  canAssignOwner: boolean
  onAssignOwner: (vehicle: IntakeOwnerlessVehicle) => void
  onAddVehicle: (customer: { id: string, name: string }) => void
  onService: (vehicle: { id: string, description: string, customerId: string }) => void
  activeVehicleId?: string | null
}

/** Vehicle and customer columns of the intake search. */
export function IntakeSearchResults({ results, canRegister, canCreateOrder, canAssignOwner, onAssignOwner, onAddVehicle, onService, activeVehicleId }: IntakeSearchResultsProps) {
  const { t } = useTranslation('workshop')
  const overdue = useOverdueCustomers([...results.vehicles.map(vehicle => vehicle.customer?.id), ...results.customers.map(customer => customer.id)])
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {results.vehicles.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('intakeDashboard.vehicles')}</h2>
          {results.vehicles.map(vehicle => (
            <IntakeVehicleCard key={vehicle.id} vehicle={vehicle} canCreateOrder={canCreateOrder} canAssignOwner={canAssignOwner} onAssignOwner={onAssignOwner} onService={onService} active={vehicle.id === activeVehicleId} paymentHint={overdue.get(vehicle.customer?.id ?? '')} />
          ))}
        </div>
      )}

      {results.customers.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('intakeDashboard.customers')}</h2>
          {results.customers.map(customer => (
            <IntakeCustomerCard
              key={customer.id}
              customer={customer}
              paymentHint={overdue.get(customer.id)}
              canRegister={canRegister}
              canCreateOrder={canCreateOrder}
              onAddVehicle={onAddVehicle}
              onService={onService}
            />
          ))}
        </div>
      )}
    </div>
  )
}
