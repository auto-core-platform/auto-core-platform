import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useAccess } from '@/access/use-access'
import { AuditHistoryLink } from '@/components/audit/AuditHistoryLink'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useVehicle } from '@/api/vehicles'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { Badge } from '@/components/ui/badge'
import { VehicleDialog } from '@/components/vehicles/VehicleDialog'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { ChangeCustomerDialog } from './ChangeCustomerDialog'
import { TransferTyreSetsPrompt } from '@/features/tyre-storage/TransferTyreSetsPrompt'
import { VehicleLifecycle } from './VehicleLifecycle'
import { VehicleMoreMenu } from './VehicleMoreMenu'
import { VehicleVinCopy } from './VehicleVinCopy'
import { VehicleHolderCard } from './VehicleHolderCard'
import { VehicleInfoCard } from './VehicleInfoCard'
import { VehicleFilePhotos } from '@/features/vehicle-stock/photos/VehiclePhotoPanel'
import { OpenBookingRequestsHint } from '@/components/online-booking/OpenBookingRequestsHint'
import { VehicleOpenDueDates } from './VehicleOpenDueDates'
import { VehicleDeclinedWork } from './VehicleDeclinedWork'
import { VehicleNoticesSection } from './VehicleNoticesSection'
import { VehicleOrderTabs } from './VehicleOrderTabs'
import { VehiclePartiesSection } from './VehiclePartiesSection'
import { useChangeCustomer } from './useVehicleDetailMutations'
import { getVehicleTitle, type VehicleDetailResponse } from './vehicle-detail-model'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'

function VehicleDetailContent({ vehicle }: { vehicle: VehicleDetailResponse }) {
  const { t } = useTranslation('vehicles')
  const actions = createVehiclePageActions(t)
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  const [startServiceOpen, setStartServiceOpen] = useState(false)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const { openDialog: openCustomerDialog, dialogProps: customerDialogProps, transferProps } = useChangeCustomer(vehicle)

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
      {/* AUT-3633: the title keeps a readable width; actions that do not fit next to it move below. Flex wrap follows
          the content width, so it also holds with the sidebar open, where a viewport breakpoint would not. */}
      <div className={cn(PAGE_HEADER_ROW, 'sm:flex-wrap sm:gap-4')}>
        <div className='flex min-w-0 items-center gap-4 max-sm:w-full max-sm:flex-col max-sm:items-start max-sm:gap-1 sm:flex-1 sm:basis-80'>
          <RegistryActionButton
            variant='ghost'
            size='icon'
            className='shrink-0 max-sm:-ml-3 max-sm:min-w-11 [&_svg]:mr-0'
            aria-label={actions.back.label}
            label=''
            action={actions.back}
            record={vehicle}
            runContext={actionNavigation}
            access={access}
          />
          <div className='min-w-0'>
            <h1 className='break-words text-xl font-semibold tracking-tight sm:text-2xl'>
              {getVehicleTitle(vehicle, t('detail.untitled'))}
            </h1>
            <div className='flex flex-wrap items-center gap-2 text-muted-foreground text-sm'>
              {vehicle.plate && <Badge variant='outline'>{vehicle.plate}</Badge>}
              {vehicle.vin && <VehicleVinCopy vin={vehicle.vin} />}
            </div>
          </div>
        </div>
        <div className='flex flex-wrap gap-2 max-sm:w-full'>
          <RegistryActionButton className='max-sm:flex-1' action={actions.edit} record={vehicle} runContext={actionNavigation} access={access} />
          <div className='hidden sm:contents'>
            <RegistryActionButton variant='outline' action={actions.newEstimate} record={vehicle} runContext={actionNavigation} access={access} />
            <RegistryActionButton action={actions.startService} record={vehicle} runContext={actionNavigation} access={access} />
            <AuditHistoryLink record='vehicle' id={vehicle.id} />
            <RegistryActionButton variant='outline' action={actions.decommission} record={vehicle} runContext={actionNavigation} access={access} />
            <RegistryActionButton variant='outline' action={actions.delete} record={vehicle} runContext={actionNavigation} access={access} />
          </div>
          <VehicleMoreMenu vehicle={vehicle} />
        </div>
      </div>

      <VehicleLifecycle vehicle={vehicle} />

      <OpenBookingRequestsHint matcher={{ plate: vehicle.plate }} holder={vehicle.customer ?? null} />

      <VehicleDialog
        vehicle={vehicle}
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
      />

      {/* AUT-3650: holder and phone, then warnings and due dates, then open orders, then the technical data. */}
      <div className='grid grid-cols-1 lg:grid-cols-3 lg:grid-rows-[auto_1fr] gap-6 items-start'>
        <VehicleHolderCard vehicle={vehicle} />
        <div className='lg:col-span-2 lg:row-span-2'>
          <VehicleNoticesSection vehicleId={vehicle.id} orders={vehicle.workshop_orders ?? []} />
        </div>
        <VehicleOpenDueDates dueDates={vehicle.open_due_dates ?? []} />
        <VehicleDeclinedWork vehicleId={vehicle.id} />
      </div>

      <div className='grid grid-cols-1 lg:grid-cols-3 gap-6 items-start'>
        <div className='min-w-0 lg:col-span-2'>
          <VehicleOrderTabs vehicle={vehicle} />
        </div>
        <VehicleInfoCard vehicle={vehicle} className='lg:order-first' />
      </div>

      <VehiclePartiesSection vehicleId={vehicle.id} vehicleCustomer={vehicle.customer ?? null} />

      <RecordTasksCard type='vehicle' id={vehicle.id} />

      <VehicleFilePhotos vehicle={vehicle} />

      <ChangeCustomerDialog {...customerDialogProps} />
      <TransferTyreSetsPrompt {...transferProps} />

      <WorkshopOrderIntakeDialog
        open={startServiceOpen}
        onOpenChange={setStartServiceOpen}
        initialVehicleId={vehicle.id}
      />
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

  // AUT-3634: remount per vehicle, so no open dialog or typed input moves over to another one.
  return <VehicleDetailContent key={vehicle.id} vehicle={vehicle} />
}
