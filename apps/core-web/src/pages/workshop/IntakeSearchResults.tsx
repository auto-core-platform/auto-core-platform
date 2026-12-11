import { useTranslation } from 'react-i18next'
import type { WorkshopSearchResponse } from '@/api/types'
import { IntakeCustomerCard } from './IntakeCustomerCard'
import { IntakeVehicleCard } from './IntakeVehicleCard'

interface IntakeSearchResultsProps {
  results: WorkshopSearchResponse['data']
  canRegister: boolean
  canCreateOrder: boolean
  onAddVehicle: (customer: { id: string, name: string }) => void
  onService: (vehicle: { id: string, description: string, customerId: string }) => void
}

/** Vehicle and customer columns of the intake search. */
export function IntakeSearchResults({ results, canRegister, canCreateOrder, onAddVehicle, onService }: IntakeSearchResultsProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {results.vehicles.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('intakeDashboard.vehicles')}</h2>
          {results.vehicles.map(vehicle => (
            <IntakeVehicleCard key={vehicle.id} vehicle={vehicle} canCreateOrder={canCreateOrder} onService={onService} />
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
