import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useVehicle } from '@/api/vehicles'
import { HandOverParties } from './HandOverParties'
import type { useHandOver } from './use-hand-over'
import { getActiveOrders, type VehicleDetailResponse } from './vehicle-detail-model'

/** The car's open orders; they keep the payer stored on them. */
function KeptPayerOrders({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicles')
  const { data: vehicle } = useVehicle<VehicleDetailResponse>(vehicleId)
  const orders = vehicle ? getActiveOrders(vehicle) : []
  if (orders.length === 0) return null
  return (
    <div role='status' className='rounded-md border border-border bg-muted p-3 text-sm'>
      <p className='font-medium'>{t('handOver.openOrders', { count: orders.length })}</p>
      <ul className='flex flex-wrap gap-x-4'>
        {orders.map((order) => (
          <li key={`${order.type}-${order.id}`}>
            <Link
              className='inline-flex min-h-11 min-w-11 items-center underline'
              to={order.type === 'Service' ? `/workshop/orders/${order.id}` : `/sales-orders/${order.id}`}
            >
              {order.number}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** On the sale and purchase page: what ends when the car changes hands there, with "keep" per party. */
export function HandOverSection({
  vehicleId,
  handOver,
}: {
  vehicleId: string
  handOver: Pick<ReturnType<typeof useHandOver>, 'ending' | 'keepIds'> & { setKeepIds: (keepIds: string[]) => void }
}) {
  if (handOver.ending.length === 0) return null
  return (
    <div className='space-y-2'>
      <HandOverParties parties={handOver.ending} keepIds={handOver.keepIds} onKeepChange={handOver.setKeepIds} />
      <KeptPayerOrders vehicleId={vehicleId} />
    </div>
  )
}
