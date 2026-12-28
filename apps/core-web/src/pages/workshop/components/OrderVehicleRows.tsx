import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { canReadOrderTyreMeasurements } from '@/features/actions/action-role-predicates'
import { DocumentRows } from '@/components/document/DocumentRows'
import { VehicleIdentityBanner } from '@/components/workshop/VehicleIdentityBanner'
import { WorkshopOrderMeasurementsSection } from '@/components/workshop/WorkshopOrderMeasurementsSection'
import { TyreMeasurementSection } from '@/features/tyre-report/TyreMeasurementSection'
import { OrderCheckInRow } from './OrderCheckInRow'

/** What belongs to the car of the order: check-in, tyres, brakes, stored tyre sets, manufacturer data. A result opens below its line. */
export function OrderVehicleRows({ order, readOnly, tyreSets }: { order: WorkshopOrder; readOnly: boolean; tyreSets: ReactNode }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const orderId = order.id
  return (
    <DocumentRows label={t('orderMeasurements.title')} testId="order-vehicle-rows">
      <OrderCheckInRow order={order} />
      {canReadOrderTyreMeasurements(access) ? <TyreMeasurementSection parent={{ kind: 'order', id: orderId }} orderId={orderId} asRow readOnly={readOnly} /> : null}
      <WorkshopOrderMeasurementsSection orderId={orderId} />
      {tyreSets}
      <VehicleIdentityBanner vehicleId={order.vehicle.id} readOnly={readOnly} />
    </DocumentRows>
  )
}
