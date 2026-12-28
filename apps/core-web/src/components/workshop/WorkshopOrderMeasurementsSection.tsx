import type { Dispatch, SetStateAction } from 'react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { components } from '@/api/generated/openapi'
import { useAccess } from '@/access/use-access'
import {
  useApplyWorkshopMeasurement,
  useInspectionDeviceSources,
  usePreviewWorkshopMeasurement,
  useWorkshopMeasurements,
} from '@/api/workshop-measurements'
import { describeMeasurementError } from '@/api/measurement-errors'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import {
  MEASUREMENT_IMPORT_STATE_LABELS,
  MEASUREMENT_QUARANTINE_LABELS,
  MEASUREMENT_WHEEL_SIDE_LABELS,
} from '@/api/measurement-labels'
import { Button } from '@/components/ui/button'
import { DocumentRow, ROW_ACTION } from '@/components/document/DocumentRows'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StatusBadge } from '@/components/status/StatusBadge'
import { canImportWorkshopMeasurement, canReadWorkshopMeasurements } from '@/features/actions/action-role-predicates'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderMeasurementActions,
  type WorkOrderMeasurementActionContext,
  type WorkOrderMeasurementRecord,
} from '@/features/actions/work-order-measurement-actions'

type WorkshopOrderMeasurementsSectionProps = {
  orderId: string
}

/** Loads results and device sources only for members the API lets read them (AUT-2406). */
function usePermittedMeasurementReads(orderId: string, page: number) {
  const access = useAccess()
  const canRead = canReadWorkshopMeasurements(access)
  return {
    measurementsQuery: useWorkshopMeasurements(orderId, page, canRead),
    deviceSourcesQuery: useInspectionDeviceSources(canRead && canImportWorkshopMeasurement(access)),
  }
}

function useMeasurementSectionAction(
  orderId: string,
  t: ReturnType<typeof useTranslation<'workshop'>>['t'],
  onOpenImport: () => void,
) {
  const access = useAccess()
  const navigate = useNavigate()
  const measurementActions = useMemo(() => createWorkOrderMeasurementActions(t), [t])
  const measurementRecord = useMemo<WorkOrderMeasurementRecord>(
    () => ({ id: orderId }),
    [orderId],
  )
  const measurementRunContext = useMemo<WorkOrderMeasurementActionContext>(
    () => ({ navigate, page: { openImport: onOpenImport } }),
    [navigate, onOpenImport],
  )
  useRegistryActionParam(measurementActions, measurementRecord, measurementRunContext, access)
  return { access, measurementActions, measurementRecord, measurementRunContext }
}

type MeasurementImport = components['schemas']['MeasurementImportListItemDto']

function MeasurementRow({ row }: { row: MeasurementImport }) {
  const { t } = useTranslation('workshop')
  return (
    <li
      className='space-y-1 rounded-md border p-2'
    >
      <div className='flex flex-wrap items-center gap-2'>
        <StatusBadge
          status={row.state}
          label={
            MEASUREMENT_IMPORT_STATE_LABELS[row.state] ?? row.state
          }
        />
        <span className='min-w-0 break-all text-muted-foreground'>
          {row.native_measurement_reference}
        </span>
        {row.quarantine_reason ? (
          <span className='text-warning'>
            {MEASUREMENT_QUARANTINE_LABELS[row.quarantine_reason] ??
              row.quarantine_reason}
          </span>
        ) : null}
      </div>
      {row.applied_measurement ? (
        <div className='text-muted-foreground'>
          {row.applied_measurement.device_serial ? (
            <p>
              {t('measurementsSection.device', {
                serial: row.applied_measurement.device_serial,
              })}
            </p>
          ) : null}
          <ul className='grid grid-cols-2 gap-1'>
            {row.applied_measurement.wheels.map((wheel) => (
              <li key={`${row.id}-${wheel.axle}-${wheel.side}`}>
                {t('measurementsSection.axleWheel', {
                  axle: wheel.axle,
                  side:
                    MEASUREMENT_WHEEL_SIDE_LABELS[wheel.side] ?? wheel.side,
                  force: wheel.force,
                  unit: wheel.unit,
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  )
}

function MeasurementList({ rows }: { rows: MeasurementImport[] }) {
  if (rows.length === 0) {
    return null
  }
  return (
    <ul className='space-y-2 text-sm'>
      {rows.map((row) => <MeasurementRow key={row.id} row={row} />)}
    </ul>
  )
}

function MeasurementPagination({
  page,
  totalPages,
  setPage,
}: {
  page: number
  totalPages: number
  setPage: Dispatch<SetStateAction<number>>
}) {
  const { t } = useTranslation('workshop')
  if (totalPages <= 1) return null
  return (
    <div className='flex items-center justify-end gap-2 pt-1'>
      <Button
        type='button'
        variant='outline'
        size='sm'
        disabled={page <= 1}
        onClick={() => setPage((current) => Math.max(1, current - 1))}
      >
        {t('measurementsSection.back')}
      </Button>
      <span className='text-xs text-muted-foreground'>
        {t('measurementsSection.page', { page, total: totalPages })}
      </span>
      <Button
        type='button'
        variant='outline'
        size='sm'
        disabled={page >= totalPages}
        onClick={() =>
          setPage((current) => Math.min(totalPages, current + 1))
        }
      >
        {t('measurementsSection.forward')}
      </Button>
    </div>
  )
}

type MeasurementPreview = Awaited<ReturnType<ReturnType<typeof usePreviewWorkshopMeasurement>['mutateAsync']>>

type MeasurementImportBodyProps = {
  preview: MeasurementPreview | null
  deviceSources: Array<{ id: string; device_model: string; device_serial: string }>
  selectedDeviceId: string
  onDeviceChange: (id: string) => void
  reference: string
  onReferenceChange: (value: string) => void
  previewError: unknown
  applyError: unknown
}

function MeasurementImportBody({
  preview,
  deviceSources,
  selectedDeviceId,
  onDeviceChange,
  reference,
  onReferenceChange,
  previewError,
  applyError,
}: MeasurementImportBodyProps) {
  const { t } = useTranslation('workshop')
  return (
    !preview ? (
      <div className='space-y-3'>
        <div className='space-y-1'>
          <Label htmlFor='device-source'>{t('measurementsSection.deviceLabel')}</Label>
          <select
            id='device-source'
            className={mobileNativeSelectClass}
            value={selectedDeviceId}
            onChange={(event) => onDeviceChange(event.target.value)}
          >
            {deviceSources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.device_model} ({source.device_serial})
              </option>
            ))}
          </select>
        </div>
        <div className='space-y-1'>
          <Label htmlFor='measurement-ref'>{t('measurementsSection.referenceLabel')}</Label>
          <Input
            id='measurement-ref'
            value={reference}
            onChange={(event) => onReferenceChange(event.target.value)}
          />
        </div>
        {previewError !== null ? (
          <p className='text-sm text-destructive'>
            {describeMeasurementError(previewError)}
          </p>
        ) : null}
      </div>
    ) : (
      <div className='space-y-2 text-sm'>
        <div className='flex items-center gap-2'>
          <span className='text-muted-foreground'>{t('measurementsSection.status')}</span>
          <StatusBadge
            status={preview.state}
            label={
              MEASUREMENT_IMPORT_STATE_LABELS[preview.state] ??
              preview.state
            }
          />
        </div>
        <p className='text-muted-foreground'>
          {t('measurementsSection.device', {
            serial: preview.reviewed_fields.device_serial,
          })}
        </p>
        {preview.reviewed_fields.quarantine_reason ? (
          <p className='text-warning'>
            {MEASUREMENT_QUARANTINE_LABELS[
              preview.reviewed_fields.quarantine_reason
            ] ?? preview.reviewed_fields.quarantine_reason}
          </p>
        ) : null}
        <ul className='grid grid-cols-2 gap-1'>
          {preview.reviewed_fields.wheels.map((wheel) => (
            <li key={`${wheel.axle}-${wheel.side}`}>
              {t('measurementsSection.axleWheel', {
                axle: wheel.axle,
                side: MEASUREMENT_WHEEL_SIDE_LABELS[wheel.side] ?? wheel.side,
                force: wheel.force,
                unit: wheel.unit,
              })}
            </li>
          ))}
        </ul>
        {applyError !== null ? (
          <p className='text-sm text-destructive'>
            {describeMeasurementError(applyError)}
          </p>
        ) : null}
      </div>
    )
  )
}

export function WorkshopOrderMeasurementsSection({
  orderId,
}: WorkshopOrderMeasurementsSectionProps) {
  const { t } = useTranslation('workshop')
  const [page, setPage] = useState(1)
  const { measurementsQuery, deviceSourcesQuery } = usePermittedMeasurementReads(orderId, page)
  const previewMutation = usePreviewWorkshopMeasurement(orderId)
  const applyMutation = useApplyWorkshopMeasurement(orderId)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [reference, setReference] = useState('')
  const [deviceSourceId, setDeviceSourceId] = useState('')
  const [preview, setPreview] = useState<
    Awaited<ReturnType<typeof previewMutation.mutateAsync>> | null
  >(null)

  const deviceSources = deviceSourcesQuery.data?.data ?? []
  const selectedDeviceId = deviceSourceId || deviceSources[0]?.id || ''
  const meta = measurementsQuery.data?.meta
  const totalPages = meta?.pageCount ?? 1

  const resetDialog = useCallback(() => {
    setPreview(null)
    previewMutation.reset()
    applyMutation.reset()
  }, [applyMutation, previewMutation])

  const openImport = useCallback(() => {
    resetDialog()
    setDialogOpen(true)
  }, [resetDialog])

  const { access, measurementActions, measurementRecord, measurementRunContext } =
    useMeasurementSectionAction(orderId, t, openImport)

  const rows = measurementsQuery.data?.data ?? []
  // Without a test bench at this site there is nothing to import.
  if (rows.length === 0 && deviceSources.length === 0) return null

  return (
    <>
      <DocumentRow
        title={t('orderMeasurements.brakes')}
        testId='order-brakes-row'
        action={
          deviceSources.length > 0 ? (
            <RegistryActionButton
              action={measurementActions[0]}
              record={measurementRecord}
              runContext={measurementRunContext}
              access={access}
              label={t('orderMeasurements.import')}
              aria-label={t('measurementsSection.import')}
              variant='outline'
              size='sm'
              showIcon={false}
              className={ROW_ACTION}
            />
          ) : null
        }
      >
        {rows.length > 0 ? (
          <>
            <MeasurementList rows={rows} />
            <MeasurementPagination page={page} totalPages={totalPages} setPage={setPage} />
          </>
        ) : null}
      </DocumentRow>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) resetDialog()
          setDialogOpen(open)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('measurementsSection.dialogTitle')}</DialogTitle>
            <DialogDescription>{t('measurementsSection.dialogDescription')}</DialogDescription>
          </DialogHeader>

          <MeasurementImportBody
            preview={preview}
            deviceSources={deviceSources}
            selectedDeviceId={selectedDeviceId}
            onDeviceChange={setDeviceSourceId}
            reference={reference}
            onReferenceChange={setReference}
            previewError={previewMutation.error}
            applyError={applyMutation.error}
          />

          <DialogFooter className='gap-2'>
            {!preview ? (
              <Button
                disabled={
                  previewMutation.isPending ||
                  !reference.trim() ||
                  !selectedDeviceId
                }
                onClick={async () => {
                  const result = await previewMutation.mutateAsync({
                    device_source_id: selectedDeviceId,
                    native_measurement_reference: reference.trim(),
                  })
                  setPreview(result)
                }}
              >
                {t('measurementsSection.preview')}
              </Button>
            ) : (
              <Button
                disabled={
                  applyMutation.isPending ||
                  preview.state !== 'READY_FOR_REVIEW' ||
                  !preview.fingerprint
                }
                onClick={async () => {
                  if (!preview.fingerprint) return
                  await applyMutation.mutateAsync({
                    importId: preview.id,
                    fingerprint: preview.fingerprint,
                    version: preview.version,
                  })
                  setDialogOpen(false)
                  resetDialog()
                }}
              >
                {t('measurementsSection.apply')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
