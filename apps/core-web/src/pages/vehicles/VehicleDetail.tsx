import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useAccess } from '@/access/use-access'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useVehicle } from '@/api/vehicles'
import { StartServiceDialog } from '@/components/workshop/StartServiceDialog'
import { Badge } from '@/components/ui/badge'
import { VehicleDialog } from '@/components/vehicles/VehicleDialog'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { ChangeCustomerDialog } from './ChangeCustomerDialog'
import { VehicleInfoCard } from './VehicleInfoCard'
import { OpenBookingRequestsHint } from '@/components/online-booking/OpenBookingRequestsHint'
import { VehicleOpenDueDates } from './VehicleOpenDueDates'
import { VehicleNoticesSection } from './VehicleNoticesSection'
import { VehicleOrderTabs } from './VehicleOrderTabs'
import { VehiclePartiesSection } from './VehiclePartiesSection'
import { useChangeCustomer } from './useVehicleDetailMutations'
import { getVehicleDescription, getVehicleTitle, type VehicleDetailResponse } from './vehicle-detail-model'

function VehicleDetailContent({ vehicle }: { vehicle: VehicleDetailResponse }) {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const actions = createVehiclePageActions(t)
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  const [startServiceOpen, setStartServiceOpen] = useState(false)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const { openDialog: openCustomerDialog, dialogProps: customerDialogProps } = useChangeCustomer(vehicle)

  const handleCreateServiceOrder = () => {
    if (!vehicle.customer?.id) {
      toast.error(t('detail.serviceOrderNeedsCustomer'))
      return
    }
    setStartServiceOpen(true)
  }

  useActionParamOpen(ENTITY_ACTION_IDS.vehicleStartService, () => {
    if (actions.startService.isAllowed(access)) handleCreateServiceOrder()
  })
  useActionParamOpen(ENTITY_ACTION_IDS.vehicleEdit, () => {
    if (actions.edit.isAllowed(access)) setEditDialogOpen(true)
  })
  useActionParamOpen(ENTITY_ACTION_IDS.vehicleChangeCustomer, () => {
    if (actions.changeCustomer.isAllowed(access)) openCustomerDialog()
  })

  return (
    <div className={cn('space-y-6', PHONE_TOUCH_CONTROLS)}>
      <div className={cn(PAGE_HEADER_ROW, 'sm:gap-4')}>
        <div className='flex min-w-0 items-center gap-4 max-sm:w-full'>
          <RegistryActionButton
            variant='ghost'
            size='icon'
            className='shrink-0 max-sm:min-w-11 [&_svg]:mr-0'
            aria-label={actions.back.label}
            label=''
            action={actions.back}
            record={vehicle}
            runContext={actionNavigation}
            access={access}
          />
          <div className='min-w-0'>
            <h1 className='break-words text-xl font-semibold tracking-tight sm:text-2xl'>
              {getVehicleTitle(vehicle, t('detail.idLabel', { id: vehicle.id.substring(0, 8) }))}
            </h1>
            <div className='flex flex-wrap items-center gap-2 text-muted-foreground text-sm'>
              <span>{t('detail.idLabel', { id: vehicle.id.substring(0, 8) })}</span>
              {vehicle.plate && <Badge variant='outline'>{vehicle.plate}</Badge>}
            </div>
          </div>
        </div>
        <div className='flex gap-2 max-sm:w-full max-sm:flex-wrap'>
          <RegistryActionButton className='max-sm:flex-1' action={actions.edit} record={vehicle} runContext={actionNavigation} access={access} />
          <RegistryActionButton className='max-sm:flex-1' variant='outline' action={actions.newEstimate} record={vehicle} runContext={actionNavigation} access={access} />
          <RegistryActionButton className='max-sm:flex-1' action={actions.startService} record={vehicle} runContext={actionNavigation} access={access} />
        </div>
      </div>

      <OpenBookingRequestsHint matcher={{ plate: vehicle.plate }} />

      <VehicleDialog
        vehicle={vehicle}
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
      />

      <div className='grid grid-cols-1 lg:grid-cols-3 gap-6 items-start'>
        <VehicleInfoCard vehicle={vehicle} />
        <div className='lg:col-span-2'>
          <VehicleOrderTabs vehicle={vehicle} />
        </div>
      </div>

      <div className='grid grid-cols-1 lg:grid-cols-2 gap-6 items-start'>
        <VehiclePartiesSection vehicleId={vehicle.id} vehicleCustomer={vehicle.customer ?? null} />
        <VehicleOpenDueDates dueDates={vehicle.open_due_dates ?? []} />
      </div>

      <VehicleNoticesSection vehicleId={vehicle.id} orders={vehicle.workshop_orders ?? []} />

      <ChangeCustomerDialog {...customerDialogProps} />

      {vehicle.customer && (
        <StartServiceDialog
          open={startServiceOpen}
          onOpenChange={setStartServiceOpen}
          customerId={vehicle.customer.id}
          vehicleId={vehicle.id}
          vehicleDescription={getVehicleDescription(vehicle)}
          onCreated={(order) => navigate(`/workshop/orders/${order.id}`)}
        />
      )}
    </div>
  )
}

export default function VehicleDetail() {
  const { t } = useTranslation('vehicles')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const { id = '' } = useParams<{ id: string }>()
  const { data: vehicle, isLoading, isError, error } = useVehicle<VehicleDetailResponse>(id)

  if (isLoading) {
    return <DetailSkeleton label={t('detail.loading')} />
  }

  if (isError) {
    return (
      <div className='p-8 text-center'>
        {t('detail.loadFailed', {
          message: getErrorMessage(error, t('shared.unknownError')),
        })}
      </div>
    )
  }

  if (!vehicle) {
    return (
      <Empty>
        <EmptyDescription>{t('detail.notFound')}</EmptyDescription>
      </Empty>
    )
  }

  return <VehicleDetailContent vehicle={vehicle} />
}
