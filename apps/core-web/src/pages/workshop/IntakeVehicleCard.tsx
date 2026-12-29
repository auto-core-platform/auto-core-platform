import { useTranslation } from 'react-i18next'
import { customerContactName, formatCustomerName } from '@/lib/format-customer-name'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { Card, CardContent } from '@/components/ui/card'
import type { WorkshopSearchResponse } from '@/api/types'
import type { LegacyOpenItemOverdueCustomer } from '@/api/useLegacyOpenItems'
import { PaymentHintBadge } from '@/components/customers/OverdueInvoicesHint'
import { IntakeActiveOrderLines, IntakeVehicleAction, isScheduledOrder } from './IntakeVehicleOrder'
import { IntakeNoOwnerHint, type IntakeOwnerlessVehicle } from './IntakeAssignOwner'
import { IntakePickerlLine } from './IntakePickerlLine'
import { formatMakeModelYear, IntakeLastVisit, IntakePhoneLink, IntakePlate } from './IntakeVehicleFacts'

type SearchVehicle = WorkshopSearchResponse['data']['vehicles'][number]

interface IntakeVehicleCardProps {
  vehicle: SearchVehicle
  canCreateOrder: boolean
  canAssignOwner: boolean
  onAssignOwner: (vehicle: IntakeOwnerlessVehicle) => void
  onService: (vehicle: { id: string, description: string, customerId: string }) => void
  active?: boolean
  paymentHint: LegacyOpenItemOverdueCustomer | undefined
}

/** Vehicle hit of the intake search with its owner and "Annehmen". */
export function IntakeVehicleCard({ vehicle, canCreateOrder, canAssignOwner, onAssignOwner, onService, active, paymentHint }: IntakeVehicleCardProps) {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  const owner = vehicle.customer
  const contact = customerContactName(owner)
  return (
    <Card className={`hover:bg-muted/50 transition-colors ${active ? 'ring-2 ring-ring' : ''}`} aria-current={active || undefined}>
      <CardContent className="p-4 flex flex-wrap justify-between items-center gap-2">
        <div className="min-w-0">
          <IntakePlate plate={vehicle.plate} className="block text-lg font-bold" />
          <div className="text-sm font-medium">{formatMakeModelYear(vehicle)}</div>
          <div className="text-sm text-muted-foreground">
            {t('intakeDashboard.vin', { vin: vehicle.vin?.trim() || tCommon('placeholders.missing') })}
          </div>
          <IntakeLastVisit visit={vehicle.last_visit} />
          <IntakePickerlLine due={vehicle.pickerl_due} />
          <IntakeActiveOrderLines orders={vehicle.active_orders} />
          {owner ? (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
              <span>
                <span className="block">{t('intakeDashboard.owner', { name: formatCustomerName(owner) })}</span>
                {contact && <span className="block text-muted-foreground" data-testid="intake-contact-person">{contact}</span>}
              </span>
              <IntakePhoneLink phone={owner.phone} />
              {paymentHint && <PaymentHintBadge asOf={paymentHint.as_of} />}
            </div>
          ) : (
            <IntakeNoOwnerHint
              canAssign={canAssignOwner}
              onAssign={() => onAssignOwner({ id: vehicle.id, description: formatVehicleLabel(vehicle) })}
            />
          )}
        </div>
        {(owner || (vehicle.active_order && !isScheduledOrder(vehicle.active_order))) && (
          <IntakeVehicleAction
            order={vehicle.active_order}
            canCreateOrder={canCreateOrder}
            idleLabel={t('intakeDashboard.startService')}
            onStart={() => owner && onService({ id: vehicle.id, description: formatVehicleLabel(vehicle), customerId: owner.id })}
          />
        )}
      </CardContent>
    </Card>
  )
}
