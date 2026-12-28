import { useTranslation } from 'react-i18next'
import { customerContactName, formatCustomerName } from '@/lib/format-customer-name'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import type { WorkshopSearchResponse } from '@/api/types'
import type { LegacyOpenItemOverdueCustomer } from '@/api/useLegacyOpenItems'
import { PaymentHintBadge } from '@/components/customers/OverdueInvoicesHint'
import { IntakeWriteGate } from './IntakeWriteGate'
import { IntakeActiveOrderLines, IntakeVehicleAction } from './IntakeVehicleOrder'
import { formatMakeModelYear, IntakeLastVisit, IntakePhoneLink, IntakePlate } from './IntakeVehicleFacts'

type SearchCustomer = WorkshopSearchResponse['data']['customers'][number]

interface IntakeCustomerCardProps {
  customer: SearchCustomer
  paymentHint: LegacyOpenItemOverdueCustomer | undefined
  canRegister: boolean
  canCreateOrder: boolean
  /** "+ Fahrzeug": opens the quick registration with this customer preselected. */
  onAddVehicle: (customer: { id: string, name: string }) => void
  onService: (vehicle: { id: string, description: string, customerId: string }) => void
}

/** Customer hit of the intake search: its vehicles with "Service" and "+ Fahrzeug", also without vehicles. */
export function IntakeCustomerCard({ customer, paymentHint, canRegister, canCreateOrder, onAddVehicle, onService }: IntakeCustomerCardProps) {
  const { t } = useTranslation('workshop')
  const contact = customerContactName(customer)
  return (
    <Card className="hover:bg-muted/50 transition-colors">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-bold">{formatCustomerName(customer)}</div>
            {contact && <div className="text-sm" data-testid="intake-contact-person">{contact}</div>}
            {paymentHint && <PaymentHintBadge asOf={paymentHint.as_of} />}
            <div className="flex flex-wrap items-center gap-x-3 text-sm">
              <IntakePhoneLink phone={customer.phone} />
              {customer.email && (
                <a href={`mailto:${customer.email}`} className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline md:min-h-0">
                  {customer.email}
                </a>
              )}
            </div>
            <div className="text-sm text-muted-foreground" data-testid="intake-vehicle-count">
              {t('intakeDashboard.vehicleCount', { count: customer.vehicles?.length ?? 0 })}
            </div>
          </div>
          <IntakeWriteGate allowed={canRegister}>
            <Button
              size="sm"
              variant="outline"
              data-action-id={ENTITY_ACTION_IDS.customerAddVehicle}
              className="max-md:min-h-11"
              onClick={() => onAddVehicle({ id: customer.id, name: formatCustomerName(customer) })}
            >
              {t('intakeDashboard.addVehicle')}
            </Button>
          </IntakeWriteGate>
        </div>
        {customer.vehicles && customer.vehicles.length > 0 && (
          <div className="mt-2 pl-2 border-l-2 space-y-2">
            <div className="text-sm font-medium">{t('intakeDashboard.vehiclesLabel')}</div>
            {customer.vehicles.map(v => (
              <div key={v.id} className="text-sm flex flex-wrap justify-between items-center gap-2 bg-card p-2 rounded border">
                <div className="min-w-0">
                  <IntakePlate plate={v.plate} className="font-bold" />
                  <span> · {formatMakeModelYear(v)}</span>
                  <IntakeLastVisit visit={v.last_visit} />
                  <IntakeActiveOrderLines orders={v.active_orders} />
                </div>
                <IntakeVehicleAction
                  order={v.active_order}
                  canCreateOrder={canCreateOrder}
                  idleLabel={t('intakeDashboard.service')}
                  variant="outline"
                  className="h-7"
                  actionId={ENTITY_ACTION_IDS.customerStartService}
                  onStart={() => onService({ id: v.id, description: `${v.make} ${v.model}`, customerId: customer.id })}
                />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
