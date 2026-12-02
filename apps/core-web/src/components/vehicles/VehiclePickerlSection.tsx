import { useState } from 'react'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createVehicleInspectionActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { useOpenPickerlWorkshopOrder } from '@/api/vehicles'
import { useAuthSession } from '@/api/auth-session'
import { useVehicleInspectionRecords } from '@/api/vehicle-inspection-records'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { RecordPickerlDialog } from './RecordPickerlDialog'
import { InspectionImportDialog } from './InspectionImportDialog'
import { useInspectionSourceConnections } from '@/api/vehicle-inspection-imports'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'

type PickerlDue = components['schemas']['PickerlDueDto']

function shouldShowPickerlStatus(status: PickerlDue['status'] | undefined): status is Exclude<PickerlDue['status'], 'OK'> {
  return Boolean(status && status !== 'OK')
}

/** Imported records are evidence: the record table offers no edit or delete for them. */
function PickerlSourceLabel({ source }: { source: string }) {
  const { t } = useTranslation('vehicles')
  if (source === 'EBV_IMPORTED') {
    return <>{t('pickerlSection.sourceEbv')}</>
  }
  if (source === 'LEGACY_IMPORT') {
    return <>{t('pickerlSection.sourceLegacy')}</>
  }
  return <>{t('pickerlSection.sourceManual')}</>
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
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-11 w-11 sm:h-5 sm:w-5 text-warning hover:text-warning"
          aria-label={t('pickerlSection.warningsInfoAria')}
        >
          <Info className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 text-xs" aria-label={t('pickerlSection.warningsInfoAria')}>
        <ul className="text-warning list-disc pl-4 space-y-1">
          {warnings.map((warning) => (
            <li key={warning.code}>{formatWarning(warning)}</li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

export function VehiclePickerlSection({
  vehicleId,
  pickerlDue,
}: VehiclePickerlSectionProps) {
  const { t } = useTranslation('vehicles')
  const emDash = t('shared.emDash')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [intakeOpen, setIntakeOpen] = useState(false)
  const connectionsQuery = useInspectionSourceConnections()
  const primaryConnectionId = connectionsQuery.data?.data[0]?.id
  const actionNavigation = useRecordActionNavigation()
  const sessionQuery = useAuthSession()
  const role = sessionQuery.data?.activeRole
  const canRecord = canRecordVehicleInspection(role)
  const { data: records = [], isLoading } = useVehicleInspectionRecords(vehicleId)
  const openOrderQuery = useOpenPickerlWorkshopOrder(vehicleId)
  const actions = createVehicleInspectionActions(t)
  const record = { id: vehicleId, connectionId: primaryConnectionId, openOrder: openOrderQuery.data }

  useActionParamOpen(ENTITY_ACTION_IDS.vehicleRecordInspection, () => {
    if (canRecord) setDialogOpen(true)
  })
  useActionParamOpen(connectionsQuery.isLoading ? [] : ENTITY_ACTION_IDS.vehicleImportInspection, () => {
    if (canRecord && actions.import.isEnabled(record)) setImportOpen(true)
  })
  useActionParamOpen(openOrderQuery.isLoading ? [] : ENTITY_ACTION_IDS.vehicleCreateInspectionOrder, () => {
    if (canRecord && actions.createOrder.isEnabled(record)) setIntakeOpen(true)
  })

  const hasNoInspectionRecordsWarning = pickerlDue?.warnings?.some(
    (warning) => warning.code === 'NO_INSPECTION_RECORDS',
  )

  /** The server sends the warning in one language; the screen shows it in the UI language and keeps the server text for a code it does not know. */
  function formatWarning(warning: { code: string; message: string }) {
    const month = /(\d{4})-(\d{2})/.exec(warning.message)
    return t(`pickerlSection.warnings.${warning.code}`, {
      defaultValue: warning.message,
      month: month ? `${month[2]}/${month[1]}` : '',
    })
  }

  function formatDueMonth(dueMonth: string | null | undefined) {
    if (!dueMonth) {
      return t('pickerlSection.unknownMonth')
    }
    const [year, month] = dueMonth.split('-')
    return `${month}/${year}`
  }

  return (
    <div className='pt-4 border-t space-y-3'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between'>
        <div className='min-w-0'>
          <div className='flex items-center gap-1.5'>
            <div className='text-sm font-medium'>{t('pickerlSection.title')}</div>
            {pickerlDue?.warnings?.length ? (
              <PickerlWarningsInfo
                warnings={pickerlDue.warnings}
                formatWarning={formatWarning}
              />
            ) : null}
          </div>
        </div>
        <div className='flex flex-wrap gap-2'>
          <RegistryActionButton size='sm' variant='default' action={actions.record} record={record} runContext={actionNavigation} role={role} />
          <RegistryActionButton size='sm' action={actions.import} record={record} runContext={actionNavigation} role={role} />
          <RegistryActionButton size='sm' action={actions.openOrder} record={record} runContext={actionNavigation} role={role} />
          <RegistryActionButton size='sm' action={actions.createOrder} record={record} runContext={actionNavigation} role={role} />
          {canRecord && !openOrderQuery.data && openOrderQuery.data !== null ? (
            <Button size='sm' variant='outline' disabled>
              {t('pickerlSection.checkingOrder')}
            </Button>
          ) : null}
        </div>
      </div>

      <div className='flex flex-wrap items-center gap-2 text-sm'>
        <span className='text-muted-foreground'>{t('pickerlSection.dueLabel')}</span>
        <span className='font-medium'>{formatDueMonth(pickerlDue?.due_month)}</span>
        {shouldShowPickerlStatus(pickerlDue?.status) ? (
          <StatusBadge status={pickerlDue.status} />
        ) : null}
      </div>

      {pickerlDue?.status === 'UNKNOWN' ? (
        <p className='text-xs text-muted-foreground'>
          {hasNoInspectionRecordsWarning
            ? t('pickerlSection.noInspectionRecorded')
            : t('pickerlSection.missingFirstRegistration')}
        </p>
      ) : null}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('pickerlSection.columns.inspected')}</TableHead>
            <TableHead>{t('pickerlSection.columns.sticker')}</TableHead>
            <TableHead>{t('pickerlSection.columns.source')}</TableHead>
            <TableHead>{t('pickerlSection.columns.station')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading ? (
            <TableSkeleton cols={4} rows={3} />
          ) : records.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4}>
                <Empty className='p-0 md:p-0'>
                  <EmptyDescription>{t('pickerlSection.empty')}</EmptyDescription>
                </Empty>
              </TableCell>
            </TableRow>
          ) : (
            records.map((record) => (
              <TableRow key={record.id}>
                <TableCell>
                  {typeof record.inspected_on === 'string'
                    ? record.inspected_on.slice(0, 10)
                    : record.inspected_on}
                </TableCell>
                <TableCell>
                  {String(record.plaketten_valid_until_month).padStart(2, '0')}/
                  {record.plaketten_valid_until_year}
                </TableCell>
                <TableCell>
                  <PickerlSourceLabel source={record.source} />
                </TableCell>
                <TableCell>{record.station_name ?? emDash}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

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
