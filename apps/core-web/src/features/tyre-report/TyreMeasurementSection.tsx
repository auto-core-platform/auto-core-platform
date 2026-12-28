import { useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams, type NavigateFunction, type NavigateOptions, type To } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useCreateTyreMeasurement, useOrderTyreMediaList, useTyreMeasurements, uploadOrderTyreMedia, type TyreMeasurementParent } from '@/api/tyre-measurements'
import { useGenerateWorkshopPdf } from '@/api/workshop'
import { translateApiError } from '@/api/api-error'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createWorkshopOrderTyreMeasurementAction } from '@/features/actions/work-order-row-actions'
import { canRecordTyreMeasurement } from '@/features/actions/action-role-predicates'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DocumentRow, ROW_ACTION } from '@/components/document/DocumentRows'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { generateId } from '@/lib/id'
import { useDelayedFlag } from '@/hooks/useDelayedFlag'
import { formatNumber } from '@/lib/format'
import { TyreReport, TyreStatusMark, type TyreReportMeasurement } from './TyreReport'
import { useSuggestedSeason } from './suggested-season'
import { TyreMeasurementForm, type TyreMeasurementFormState } from './TyreMeasurementForm'

type Props = {
  parent: TyreMeasurementParent
  orderId: string
  /** One line of the order page instead of a card of its own. */
  asRow?: boolean
  readOnly?: boolean
  onFormStateChange?: (state: TyreMeasurementFormState) => void
  onPhoto?: (file: File) => Promise<string>
  pendingMediaIds?: string[]
  mediaUrls?: Record<string, string>
  /** Photos deleted elsewhere on the page; the open check-in form lets go of them. */
  removedMediaIds?: string[]
}

function useOrderTyreMedia(orderId: string, editable: boolean) {
  const media = useOrderTyreMediaList(orderId, true)
  const urls = Object.fromEntries((media.data ?? []).filter((item) => item.preview_url).map((item) => [item.id, item.preview_url as string]))
  const uploadPhoto = editable ? async (file: File) => {
    const result = await uploadOrderTyreMedia(orderId, { file, clientUploadId: generateId() })
    await media.refetch()
    return result.id
  } : undefined
  return { urls, uploadPhoto }
}

function TyreMeasurementHistory({ measurements, mediaUrls }: {
  measurements: ReturnType<typeof useTyreMeasurements>
  mediaUrls: Record<string, string>
}) {
  const { t } = useTranslation('workshop')
  const showLoading = useDelayedFlag(measurements.isLoading)
  if (measurements.isLoading) return showLoading ? <Skeleton className="h-40 w-full" /> : null
  if (measurements.isError) return <form onSubmit={(event) => { event.preventDefault(); void measurements.refetch() }}>
    <p role="alert" className="text-sm text-destructive">{translateApiError(measurements.error)}</p>
    <Button type="submit" variant="outline">{t('checkIn.actions.retry')}</Button>
  </form>
  const latest = measurements.data?.data[0]
  return latest ? <TyreReport measurement={latest} mediaUrls={mediaUrls} /> : null
}

function OrderMeasurementDialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function useOrderModalAction(active: boolean) {
  const [search, setSearch] = useSearchParams()
  const isModalOpen = active && search.get('action') === 'recordTyreMeasurement'
  const closeModal = () => setSearch((previous) => {
    const next = new URLSearchParams(previous)
    next.delete('action')
    return next
  }, { replace: true })
  return { isModalOpen, closeModal }
}

/** Opening the measurement dialog navigates by path; keep the originating task so "Zurück zur Aufgabe" survives. */
function keepTaskId(navigate: NavigateFunction, taskId: string | null): NavigateFunction {
  if (!taskId) return navigate
  const withTask = (to: To): To => {
    if (typeof to !== 'string') return to
    const [path, query = ''] = to.split('?')
    const params = new URLSearchParams(query)
    params.set('taskId', taskId)
    return `${path}?${params.toString()}`
  }
  return ((to: To | number, options?: NavigateOptions) =>
    typeof to === 'number' ? navigate(to) : navigate(withTask(to), options)) as NavigateFunction
}

/** One line of the order page: the verdict and the lowest tread; the whole report opens below it. */
function TyreRow({ latest, empty, mediaUrls, failure, action }: {
  latest?: TyreReportMeasurement
  /** Said while nothing is measured; null as long as that is not known. */
  empty: string | null
  mediaUrls: Record<string, string>
  /** Stands below the line while the measurements cannot be read. */
  failure: ReactNode
  action: ReactNode
}) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const treads = (latest?.wheels ?? []).map((wheel) => wheel.evaluation.minimumTreadMm).filter((mm) => mm != null)
  const info = latest ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-foreground">
      <TyreStatusMark worstStatus={latest.worstStatus} />
      {treads.length > 0 ? <span>{t('orderMeasurements.lowestTread', { mm: formatNumber(Math.min(...treads)) })}</span> : null}
      <Button variant="link" size="sm" className="min-h-11 px-0 sm:ml-auto sm:pointer-fine:h-6 sm:pointer-fine:min-h-6" data-action-exempt="ui-state" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {t(open ? 'orderMeasurements.hide' : 'orderMeasurements.show')}
      </Button>
    </div>
  ) : (
    empty
  )
  if (!latest && !action && !failure) return null
  return (
    <DocumentRow title={t('orderMeasurements.tyres')} testId="order-tyres-row" info={info} action={action}>
      {failure}
      {latest && open ? <TyreReport measurement={latest} mediaUrls={mediaUrls} titled={false} /> : null}
    </DocumentRow>
  )
}

/** The measurements of the order, the photos to them, and the dialog that adds one. */
function useOrderTyres({ orderId, parent, editable, mediaUrls }: { orderId: string; parent: TyreMeasurementParent; editable: boolean; mediaUrls: Record<string, string> }) {
  const [search] = useSearchParams()
  const measurements = useTyreMeasurements(parent, true)
  const create = useCreateTyreMeasurement(parent)
  const { isModalOpen, closeModal } = useOrderModalAction(editable)
  const media = useOrderTyreMedia(orderId, editable)
  const latest = measurements.data?.data[0]
  const suggested = useSuggestedSeason({ taskId: search.get('taskId'), lastMeasurement: latest })

  const save = async (body: Parameters<typeof create.mutateAsync>[0]) => {
    await create.mutateAsync(body)
    closeModal()
  }
  return { measurements, latest, suggested, urls: { ...media.urls, ...mediaUrls }, uploadPhoto: media.uploadPhoto, save, isModalOpen, closeModal }
}

function useRecordTyresButton(orderId: string, access: Access) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const generatePdf = useGenerateWorkshopPdf()
  const taskNavigate = keepTaskId(navigate, search.get('taskId'))
  return { action: createWorkshopOrderTyreMeasurementAction(t), record: { id: orderId }, runContext: { navigate: taskNavigate, generatePdf, t }, access }
}

type RecordTyresButton = ReturnType<typeof useRecordTyresButton>

/** The line of the order page. `button` is null while nothing may be recorded. */
function OrderTyreRow({ tyres, button }: { tyres: ReturnType<typeof useOrderTyres>; button: RecordTyresButton | null }) {
  const { t } = useTranslation('workshop')
  const { measurements, latest, urls } = tyres
  return (
    <TyreRow
      latest={latest}
      empty={measurements.data ? t('orderMeasurements.notRecorded') : null}
      mediaUrls={urls}
      failure={measurements.isError ? <TyreMeasurementHistory measurements={measurements} mediaUrls={urls} /> : null}
      action={
        button ? (
          <RegistryActionButton
            {...button}
            label={t(latest ? 'orderMeasurements.update' : 'orderMeasurements.record')}
            aria-label={t('tyreReport.record')}
            size="sm"
            showIcon={false}
            className={ROW_ACTION}
          />
        ) : null
      }
    />
  )
}

function OrderTyreCard({ tyres, button }: { tyres: ReturnType<typeof useOrderTyres>; button: RecordTyresButton | null }) {
  const { t } = useTranslation('workshop')
  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 sm:flex-row">
        <CardTitle>{t('tyreReport.title')}</CardTitle>
        {button && <RegistryActionButton {...button} className="min-h-11" />}
      </CardHeader>
      <CardContent className="space-y-4">
        <TyreMeasurementHistory measurements={tyres.measurements} mediaUrls={tyres.urls} />
      </CardContent>
    </Card>
  )
}

function OrderTyreSection({
  orderId,
  parent,
  asRow,
  readOnly,
  access,
  siteId,
  mediaUrls,
  onFormStateChange,
}: {
  asRow: boolean
  orderId: string
  parent: TyreMeasurementParent
  readOnly: boolean
  access: Access
  siteId?: string | null
  mediaUrls: Record<string, string>
  onFormStateChange?: (state: TyreMeasurementFormState) => void
}) {
  const { t } = useTranslation('workshop')
  const tyres = useOrderTyres({ orderId, parent, editable: !readOnly, mediaUrls })
  const recordButton = useRecordTyresButton(orderId, access)
  const button = readOnly ? null : recordButton
  const View = asRow ? OrderTyreRow : OrderTyreCard

  return (
    <>
      <View tyres={tyres} button={button} />
      <OrderMeasurementDialog open={tyres.isModalOpen} onClose={tyres.closeModal} title={t('tyreReport.record')}>
        {button && tyres.measurements.data && tyres.suggested.ready && (
          <TyreMeasurementForm
            key={siteId ?? 'no-site'}
            onStateChange={onFormStateChange}
            initial={tyres.latest}
            suggestedSeason={tyres.suggested.season}
            mediaUrls={tyres.urls}
            onPhoto={tyres.uploadPhoto}
            onSave={tyres.save}
          />
        )}
      </OrderMeasurementDialog>
    </>
  )
}

function CheckInTyreSection({
  parent,
  readOnly,
  siteId,
  pendingMediaIds,
  mediaUrls,
  onFormStateChange,
  onPhoto,
  removedMediaIds,
}: {
  removedMediaIds?: string[]
  parent: TyreMeasurementParent
  readOnly: boolean
  siteId?: string | null
  pendingMediaIds?: string[]
  mediaUrls: Record<string, string>
  onFormStateChange?: (state: TyreMeasurementFormState) => void
  onPhoto?: (file: File) => Promise<string>
}) {
  const { t } = useTranslation('workshop')
  const measurements = useTyreMeasurements(parent, true)
  const create = useCreateTyreMeasurement(parent)
  const editable = !readOnly

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 sm:flex-row">
        <CardTitle>{t('tyreReport.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <TyreMeasurementHistory measurements={measurements} mediaUrls={mediaUrls} />
        {editable && measurements.data && (
          <TyreMeasurementForm
            key={siteId ?? 'no-site'}
            onStateChange={onFormStateChange}
            initial={measurements.data.data[0]}
            pendingMediaIds={pendingMediaIds}
            mediaUrls={mediaUrls}
            onPhoto={onPhoto}
            removedMediaIds={removedMediaIds}
            onSave={async (body) => {
              await create.mutateAsync(body)
            }}
          />
        )}
      </CardContent>
    </Card>
  )
}

export function TyreMeasurementSection({
  parent,
  orderId,
  asRow = false,
  readOnly = false,
  onFormStateChange,
  onPhoto,
  pendingMediaIds,
  mediaUrls = {},
  removedMediaIds,
}: Props) {
  const session = useAuthSession().data
  const access = useAccess()
  if (!canRecordTyreMeasurement(access)) return null

  if (parent.kind === 'order') {
    return (
      <OrderTyreSection
        orderId={orderId}
        parent={parent}
        asRow={asRow}
        readOnly={readOnly}
        access={access}
        siteId={session?.activeSiteId}
        mediaUrls={mediaUrls}
        onFormStateChange={onFormStateChange}
      />
    )
  }

  return (
    <CheckInTyreSection
      parent={parent}
      readOnly={readOnly}
      siteId={session?.activeSiteId}
      pendingMediaIds={pendingMediaIds}
      mediaUrls={mediaUrls}
      onFormStateChange={onFormStateChange}
      onPhoto={onPhoto}
      removedMediaIds={removedMediaIds}
    />
  )
}
