import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTyreSetsByVehicle } from '@/api/tyre-storage'
import { useAccess } from '@/access/use-access'
import { canReadOrderTyreMeasurements, canReadTyreSetsByVehicle, canReadWorkshopMeasurements } from '@/features/actions/action-role-predicates'
import { useTyreMeasurements } from '@/api/tyre-measurements'
import { useWorkshopMeasurements } from '@/api/workshop-measurements'
import { WorkshopOrderMeasurementsSection } from '@/components/workshop/WorkshopOrderMeasurementsSection'
import { TyreMeasurementSection } from '@/features/tyre-report/TyreMeasurementSection'

const ORDER_PARENT_KIND = 'order' as const

/**
 * Optional tyre/brake measurement sections of a work order. Collapsed into one row while
 * both are empty so they do not push the tasks down; the children stay mounted, so the
 * record/import actions (also the `?action=` deep links) keep working.
 */
export function OrderMeasurementsGroup({ orderId, vehicleId, tyreSets }: { orderId: string; vehicleId: string; tyreSets: ReactNode }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const canReadTyres = canReadOrderTyreMeasurements(access)
  const tyre = useTyreMeasurements({ kind: ORDER_PARENT_KIND, id: orderId }, canReadTyres)
  const brakes = useWorkshopMeasurements(orderId, 1, canReadWorkshopMeasurements(access))
  const storedSets = useTyreSetsByVehicle(vehicleId, canReadTyreSetsByVehicle(access))
  const hasData =
    (tyre.data?.data.length ?? 0) > 0 ||
    (brakes.data?.data.length ?? 0) > 0 ||
    (storedSets.data?.data?.length ?? 0) > 0
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  const open = userOpen ?? hasData

  return (
    <Collapsible open={open} onOpenChange={setUserOpen} className="min-w-0" data-testid="order-measurements-group">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left">
        <span className="min-w-0">
          <span className="text-sm font-medium">{t('orderMeasurements.title')}</span>
          {open ? null : (
            <span className="ml-2 text-sm text-muted-foreground">{t('orderMeasurements.emptyHint')}</span>
          )}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent forceMount hidden={!open} className="mt-4 space-y-6">
        {tyreSets}
        {canReadTyres ? <TyreMeasurementSection parent={{ kind: ORDER_PARENT_KIND, id: orderId }} orderId={orderId} /> : null}
        <div className="min-w-0">
          <WorkshopOrderMeasurementsSection orderId={orderId} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
