import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { canReadOrderTyreMeasurements } from '@/features/actions/action-role-predicates'
import { DocumentRows } from '@/components/document/DocumentRows'
import { VehicleIdentityBanner } from '@/components/workshop/VehicleIdentityBanner'
import { WorkshopOrderMeasurementsSection } from '@/components/workshop/WorkshopOrderMeasurementsSection'
import { TyreMeasurementSection } from '@/features/tyre-report/TyreMeasurementSection'

/** What belongs to the car of the order: tyres, brakes, stored tyre sets, manufacturer data. A result opens below its line. */
export function OrderVehicleRows({ orderId, vehicleId, readOnly, tyreSets }: { orderId: string; vehicleId: string; readOnly: boolean; tyreSets: ReactNode }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  return (
    <DocumentRows label={t('orderMeasurements.title')} testId="order-vehicle-rows">
      {canReadOrderTyreMeasurements(access) ? <TyreMeasurementSection parent={{ kind: 'order', id: orderId }} orderId={orderId} asRow readOnly={readOnly} /> : null}
      <WorkshopOrderMeasurementsSection orderId={orderId} />
      {tyreSets}
      <VehicleIdentityBanner vehicleId={vehicleId} readOnly={readOnly} />
    </DocumentRows>
  )
}
