import { useState } from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createVehicleInspectionActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { PickerlRecordsTable } from './PickerlRecordsTable'
import { PickerlOpenOrderOtherSiteNote } from './PickerlOpenOrderOtherSiteNote'
import { useOpenPickerlWorkshopOrder } from '@/api/vehicles'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useVehicleInspectionRecords } from '@/api/vehicle-inspection-records'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { PickerlStatusBadge } from '@/components/vehicles/PickerlStatusBadge'
import { Button } from '@/components/ui/button'
import { RecordPickerlDialog } from './RecordPickerlDialog'
import { InspectionImportDialog } from './InspectionImportDialog'
import { useInspectionSourceConnections } from '@/api/vehicle-inspection-imports'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'

type PickerlDue = components['schemas']['PickerlDueDto']

function shouldShowPickerlStatus(status: PickerlDue['status'] | undefined): status is Exclude<PickerlDue['status'], 'OK'> {
  return Boolean(status && status !== 'OK')
}

type VehiclePickerlSectionProps = {
  vehicleId: string
  pickerlDue?: PickerlDue | null
}

function PickerlWarningsInfo({
  warnings,
  formatWarning,
}: {
  warnings: Array<{ code: string; message: string }>
  formatWarning: (warning: { code: string; message: string }) => string
}) {
  const { t } = useTranslation('vehicles')

  return (
    <InfoHint label={t('pickerlSection.warningsInfoAria')} className="text-warning hover:text-warning">
        <ul className="text-warning list-disc pl-4 space-y-1">
          {warnings.map((warning) => (
            <li key={warning.code}>{formatWarning(warning)}</li>
          ))}
        </ul>
      </InfoHint>
  )
}

function PickerlOrderCheckingButton({ visible }: { visible: boolean }) {
  const { t } = useTranslation('vehicles')
  if (!visible) return null
  return (
    <Button size='sm' variant='outline' disabled>
      {t('pickerlSection.checkingOrder')}
    </Button>
  )
}

/** The unknown state names these two itself, so the info hint does not repeat them. */
const INLINE_UNKNOWN_WARNINGS = new Set(['FIRST_REGISTRATION_MISSING', 'NO_INSPECTION_RECORDS'])

/** Engine notes for developers and audit (assumed vehicle class, WKO source): the user cannot act on them, so they never reach the info hint. */
const INTERNAL_WARNINGS = new Set(['VEHICLE_CLASS_ASSUMED_M1', 'WKO_GUIDANCE_NOT_RIS_VERIFIED'])

function PickerlTitleRow({ pickerlDue }: { pickerlDue?: PickerlDue | null }) {
  const { t } = useTranslation('vehicles')

  /** The inline reason below already states a missing Erstzulassung; the info hint keeps the other warnings. */
  const hintWarnings = pickerlDue?.warnings?.filter((warning) => !INLINE_UNKNOWN_WARNINGS.has(warning.code) && !INTERNAL_WARNINGS.has(warning.code))

  /** The server sends the warning in one language; the screen shows it in the UI language and keeps the server text for a code it does not know. */
  function formatWarning(warning: { code: string; message: string }) {
    const month = /(\d{4})-(\d{2})/.exec(warning.message)
    return t(`pickerlSection.warnings.${warning.code}`, {
      defaultValue: warning.message,
      month: month ? `${month[2]}/${month[1]}` : '',
    })
  }

  return (
    <div className='min-w-0'>
      <div className='flex items-center gap-1.5'>
        <div className='text-sm font-medium'>{t('pickerlSection.title')}</div>
        {hintWarnings?.length ? <PickerlWarningsInfo warnings={hintWarnings} formatWarning={formatWarning} /> : null}
      </div>
    </div>
  )
}

function PickerlOrderCheckStatus({
  query,
  canRecord,
}: {
  query: Pick<ReturnType<typeof useOpenPickerlWorkshopOrder>, 'isLoading' | 'isError' | 'isFetching' | 'refetch'>
  canRecord: boolean
}) {
  const { t } = useTranslation('vehicles')
  if (!canRecord) return null
  if (query.isLoading) {
    return (
      <p className='text-xs text-muted-foreground' data-testid='pickerl-order-checking-reason'>
        {t('pickerlSection.checkingOrderReason')}
      </p>
    )
  }
  if (!query.isError) return null
  return (
    <div className='flex flex-wrap items-center gap-2 text-xs text-destructive' role='alert' data-testid='pickerl-order-error'>
      <span>{t('pickerlSection.orderCheckFailed')}</span>
      <Button size='sm' variant='outline' className='min-h-11' disabled={query.isFetching} onClick={() => void query.refetch()}>
        {t('pickerlSection.orderCheckRetry')}
      </Button>
    </div>
  )
}

function formatDueMonth(dueMonth: string | null | undefined) {
  if (!dueMonth) return null
  const [year, month] = dueMonth.split('-')
  return `${month}/${year}`
}

function PickerlUnknownReason({ pickerlDue }: { pickerlDue?: PickerlDue | null }) {
  const { t } = useTranslation('vehicles')
  if (pickerlDue?.status !== 'UNKNOWN') return null
  const noRecords = pickerlDue.warnings?.some((warning) => warning.code === 'NO_INSPECTION_RECORDS')
  return (
    <p className='text-xs text-muted-foreground'>
      {noRecords ? t('pickerlSection.noInspectionRecorded') : t('pickerlSection.missingFirstRegistration')}
    </p>
  )
}

function PickerlDueSummary({ pickerlDue }: { pickerlDue?: PickerlDue | null }) {
  const { t } = useTranslation('vehicles')
  const dueMonth = formatDueMonth(pickerlDue?.due_month)

  if (!dueMonth) {
    // Unknown: one badge plus the reason, no "Fällig: Unbekannt" on top.
    return (
      <>
        <div className='flex flex-wrap items-center gap-2 text-sm' data-testid='pickerl-unknown'>
          <PickerlStatusBadge status='UNKNOWN' />
        </div>
        <PickerlUnknownReason pickerlDue={pickerlDue} />
      </>
    )
  }

  return (
    <div className='flex flex-wrap items-center gap-2 text-sm'>
      <span className='text-muted-foreground'>{t('pickerlSection.dueLabel')}</span>
      <span className='font-medium' data-testid='pickerl-due-month'>{dueMonth}</span>
      {shouldShowPickerlStatus(pickerlDue?.status) ? <PickerlStatusBadge status={pickerlDue.status} /> : null}
    </div>
  )
}

type PickerlActionParamOptions = {
  canRecord: boolean
  actions: ReturnType<typeof createVehicleInspectionActions>
  record: Parameters<ReturnType<typeof createVehicleInspectionActions>['import']['isEnabled']>[0]
  connectionsLoading: boolean
  orderLoading: boolean
  open: { record: () => void; import: () => void; createOrder: () => void }
}

/** Opens the matching dialog when the URL carries an action param; waits for the data its enablement depends on. */
function usePickerlActionParamOpen({ canRecord, actions, record, connectionsLoading, orderLoading, open }: PickerlActionParamOptions) {
  useActionParamOpen(ENTITY_ACTION_IDS.vehicleRecordInspection, () => {
    if (canRecord) open.record()
  })
  useActionParamOpen(connectionsLoading ? [] : ENTITY_ACTION_IDS.vehicleImportInspection, () => {
    if (canRecord && actions.import.isEnabled(record)) open.import()
  })
  useActionParamOpen(orderLoading ? [] : ENTITY_ACTION_IDS.vehicleCreateInspectionOrder, () => {
    if (canRecord && actions.createOrder.isEnabled(record)) open.createOrder()
  })
}

export function VehiclePickerlSection({
  vehicleId,
  pickerlDue,
}: VehiclePickerlSectionProps) {
  const { t } = useTranslation('vehicles')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [intakeOpen, setIntakeOpen] = useState(false)
  const actionNavigation = useRecordActionNavigation()
  const access = useAccess()
  const connectionsQuery = useInspectionSourceConnections(can(access, 'inspection.exchange.read'))
  const primaryConnectionId = connectionsQuery.data?.data[0]?.id
  const canRecord = canRecordVehicleInspection(access)
  const { data: records = [], isLoading } = useVehicleInspectionRecords(vehicleId)
  const openOrderQuery = useOpenPickerlWorkshopOrder(vehicleId)
  const actions = createVehicleInspectionActions(t)
  const record = { id: vehicleId, connectionId: primaryConnectionId, openOrder: openOrderQuery.data }

  usePickerlActionParamOpen({
    canRecord,
    actions,
    record,
    connectionsLoading: connectionsQuery.isLoading,
    orderLoading: openOrderQuery.isLoading,
    open: { record: () => setDialogOpen(true), import: () => setImportOpen(true), createOrder: () => setIntakeOpen(true) },
  })

  return (
    <div className='pt-4 border-t space-y-3' data-testid='pickerl-section'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between'>
        <PickerlTitleRow pickerlDue={pickerlDue} />
        <div className='flex flex-wrap gap-2'>
          <RegistryActionButton size='sm' variant='default' action={actions.record} record={record} runContext={actionNavigation} access={access} />
          <RegistryActionButton size='sm' action={actions.import} record={record} runContext={actionNavigation} access={access} />
          <RegistryActionButton size='sm' action={actions.openOrder} record={record} runContext={actionNavigation} access={access} />
          <RegistryActionButton size='sm' action={actions.createOrder} record={record} runContext={actionNavigation} access={access} />
          <PickerlOrderCheckingButton visible={canRecord && openOrderQuery.isLoading} />
        </div>
      </div>

      <PickerlOrderCheckStatus query={openOrderQuery} canRecord={canRecord} />

      <PickerlOpenOrderOtherSiteNote order={openOrderQuery.data} />

      <PickerlDueSummary pickerlDue={pickerlDue} />

      <PickerlRecordsTable records={records} isLoading={isLoading} dueMonth={formatDueMonth(pickerlDue?.due_month)} />

      <RecordPickerlDialog
        vehicleId={vehicleId}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
      />
      {primaryConnectionId ? (
        <InspectionImportDialog
          vehicleId={vehicleId}
          connectionId={primaryConnectionId}
          open={importOpen}
          onOpenChange={setImportOpen}
        />
      ) : null}
      {intakeOpen ? (
        <WorkshopOrderIntakeDialog
          open
          onOpenChange={setIntakeOpen}
          initialVehicleId={vehicleId}
          pickerlMode
        />
      ) : null}
    </div>
  )
}
