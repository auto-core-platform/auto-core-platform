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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { generateId } from '@/lib/id'
import { useDelayedFlag } from '@/hooks/useDelayedFlag'
import { TyreReport } from './TyreReport'
import { useSuggestedSeason } from './suggested-season'
import { TyreMeasurementForm, type TyreMeasurementFormState } from './TyreMeasurementForm'

type Props = {
  parent: TyreMeasurementParent
  orderId: string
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

function OrderTyreSection({
  orderId,
  parent,
  readOnly,
  access,
  siteId,
  mediaUrls,
  onFormStateChange,
}: {
  orderId: string
  parent: TyreMeasurementParent
  readOnly: boolean
  access: Access
  siteId?: string | null
  mediaUrls: Record<string, string>
  onFormStateChange?: (state: TyreMeasurementFormState) => void
}) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const taskNavigate = keepTaskId(navigate, search.get('taskId'))
  const generatePdf = useGenerateWorkshopPdf()
  const measurements = useTyreMeasurements(parent, true)
  const create = useCreateTyreMeasurement(parent)

  const editable = !readOnly
  const { isModalOpen, closeModal } = useOrderModalAction(editable)
  const media = useOrderTyreMedia(orderId, editable)
  const lastMeasurement = measurements.data?.data[0]
  const suggested = useSuggestedSeason({ taskId: search.get('taskId'), lastMeasurement })
  const urls = { ...media.urls, ...mediaUrls }

  const handleSave = async (body: Parameters<typeof create.mutateAsync>[0]) => {
    await create.mutateAsync(body)
    closeModal()
  }

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 sm:flex-row">
        <CardTitle>{t('tyreReport.title')}</CardTitle>
        {editable && (
          <RegistryActionButton
            action={createWorkshopOrderTyreMeasurementAction(t)}
            record={{ id: orderId }}
            runContext={{ navigate: taskNavigate, generatePdf, t }}
            access={access}
            className="min-h-11"
          />
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <TyreMeasurementHistory measurements={measurements} mediaUrls={urls} />
      </CardContent>
      <OrderMeasurementDialog open={isModalOpen} onClose={closeModal} title={t('tyreReport.record')}>
        {editable && measurements.data && suggested.ready && (
          <TyreMeasurementForm
            key={siteId ?? 'no-site'}
            onStateChange={onFormStateChange}
            initial={lastMeasurement}
            suggestedSeason={suggested.season}
            mediaUrls={urls}
            onPhoto={media.uploadPhoto}
            onSave={handleSave}
          />
        )}
      </OrderMeasurementDialog>
    </Card>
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
