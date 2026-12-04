import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatTyreSetStatusLabel } from '@/lib/i18n/enum-labels'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useTyreSet, type TyreSet } from '@/api/tyre-storage'
import { useAuthSession } from '@/api/auth-session'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createTyreSetDetailActions,
  createTyreSetTyreMeasurementAction,
  type TyreSetDetailActionContext,
  type TyreSetRowActionContext,
} from '@/features/actions/tyre-set-row-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { TyreReport } from '@/features/tyre-report/TyreReport'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { canRecordTyreMeasurement, canWriteTyreSet } from '@/features/actions/action-role-predicates'
import { TyreSetActionDialog } from '@/features/tyre-storage/TyreSetActionDialog'
import { TyreSetFormDialog } from '@/features/tyre-storage/TyreSetFormDialog'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'

type ActionKind = 'check-in' | 'check-out' | 'move' | 'dispose' | 'inspect'

type TyreSetHeaderProps = {
  tyreSet: TyreSet
  role: string | undefined
  runContext: TyreSetRowActionContext
  setEditOpen: (open: boolean) => void
  setAction: (action: ActionKind) => void
}

function TyreSetInspectionAction({
  tyreSet,
  role,
  runContext,
}: {
  tyreSet: TyreSet
  role: string | undefined
  runContext: TyreSetRowActionContext
}) {
  const { t } = useTranslation('workshop')
  const inspectionAction = createTyreSetTyreMeasurementAction(t)
  if (!canInspectTyreSet(inspectionAction, role, tyreSet)) return null

  return (
    <RegistryActionButton
      action={inspectionAction}
      record={tyreSet}
      runContext={runContext}
      role={role}
      className="min-h-11"
    />
  )
}

function TyreSetHeader({ tyreSet, role, runContext, setEditOpen, setAction }: TyreSetHeaderProps) {
  const { t } = useTranslation('inventory')
  const detailActions = useMemo(() => createTyreSetDetailActions(t), [t])
  const [editAction, printTagAction, checkInAction, checkOutAction, moveAction, disposeAction] =
    detailActions

  const detailContext: TyreSetDetailActionContext = useMemo(
    () => ({
      openEdit: () => setEditOpen(true),
      printTag: () => window.print(),
      openAction: (kind) => setAction(kind),
    }),
    [setAction, setEditOpen],
  )

  usePublishCurrentRecordActions('tyre_set', tyreSet, detailActions, detailContext, role, tyreSet.label)

  return (
    <div className="no-print flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
      <div className="flex items-start gap-3">
        <Button variant="ghost" size="icon" asChild className="mt-1">
          <Link to={APP_ROUTE_PATHS.tyreStorage} aria-label={t('tyreStorage.detail.backAriaLabel')}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{tyreSet.label}</h1>
          <p className="text-muted-foreground">
            {String(tyreSet.customerName ?? '')} · {tyreSet.vehiclePlate ?? t('shared.noVehicle')}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <StatusBadge status={tyreSet.status} label={formatTyreSetStatusLabel(tyreSet.status)} />
            <StatusBadge status={tyreSet.season} />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <RegistryActionButton
          action={editAction}
          record={tyreSet}
          runContext={detailContext}
          role={role}
          variant="outline"
          className="min-h-11"
        />
        <LazyNamespaceContentGate namespaces={['workshop']}>
          <TyreSetInspectionAction tyreSet={tyreSet} role={role} runContext={runContext} />
        </LazyNamespaceContentGate>
        <RegistryActionButton
          action={printTagAction}
          record={tyreSet}
          runContext={detailContext}
          role={role}
          variant="outline"
          className="min-h-11"
        />
        <RegistryActionButton
          action={checkInAction}
          record={tyreSet}
          runContext={detailContext}
          role={role}
          variant="default"
          className="min-h-11"
        />
        <RegistryActionButton
          action={checkOutAction}
          record={tyreSet}
          runContext={detailContext}
          role={role}
          variant="default"
          className="min-h-11"
        />
        <RegistryActionButton
          action={moveAction}
          record={tyreSet}
          runContext={detailContext}
          role={role}
          variant="secondary"
          className="min-h-11"
        />
        <RegistryActionButton
          action={disposeAction}
          record={tyreSet}
          runContext={detailContext}
          role={role}
          variant="destructive"
          className="min-h-11"
        />
      </div>
    </div>
  )
}

function LatestTyreReport({ measurement }: { measurement: TyreSet['latestMeasurement'] }) {
  const { t } = useTranslation('workshop')

  return (
    <section className="no-print order-2 md:order-1" aria-label={t('tyreReport.title')}>
      {measurement ? (
        <TyreReport measurement={measurement} />
      ) : (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">
          {t('tyreReport.empty')}
        </CardContent></Card>
      )}
    </section>
  )
}

function latestEventDate(
  events: TyreSet['events'],
  eventType: 'CHECK_OUT' | 'DISPOSED',
): string | null {
  let latest: string | null = null
  for (const event of events ?? []) {
    if (event.eventType !== eventType) continue
    if (!latest || new Date(event.occurredAt).getTime() > new Date(latest).getTime()) {
      latest = event.occurredAt
    }
  }
  return latest
}

function TyreSetStorageDetails({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation('inventory')
  const emDash = t('shared.emDash')
  type DetailFieldKey =
    | 'tyreStorage.detail.bin'
    | 'tyreStorage.detail.location'
    | 'tyreStorage.detail.storedSince'
    | 'tyreStorage.detail.plannedSwap'
    | 'tyreStorage.detail.dimension'
    | 'tyreStorage.detail.checkedOutAt'
    | 'tyreStorage.detail.disposedAt'

  const field = (labelKey: DetailFieldKey, value: string | null | undefined) =>
    t(labelKey, { value: value ?? emDash })

  const fieldDate = (labelKey: DetailFieldKey, value: string | null | undefined) =>
    t(labelKey, { value: value ? formatIsoDateOnly(value) : emDash })

  const showsStorage = tyreSet.status === 'IN_STORAGE'
  const showsCheckOutDate =
    tyreSet.status === 'ON_VEHICLE' || tyreSet.status === 'RETURNED'
  const showsDisposeDate = tyreSet.status === 'DISPOSED'

  return (
    <div className="no-print order-1 grid gap-4 md:order-2 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{t('tyreStorage.detail.storageTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {showsStorage ? (
            <>
              <p>{field('tyreStorage.detail.bin', tyreSet.binLabel)}</p>
              <p>{field('tyreStorage.detail.location', tyreSet.locationCode ?? tyreSet.locationId)}</p>
              <p>{fieldDate('tyreStorage.detail.storedSince', tyreSet.storedSince)}</p>
            </>
          ) : null}
          {showsCheckOutDate ? (
            <p>
              {fieldDate(
                'tyreStorage.detail.checkedOutAt',
                latestEventDate(tyreSet.events, 'CHECK_OUT'),
              )}
            </p>
          ) : null}
          {showsDisposeDate ? (
            <p>
              {fieldDate(
                'tyreStorage.detail.disposedAt',
                latestEventDate(tyreSet.events, 'DISPOSED'),
              )}
            </p>
          ) : null}
          <p>{fieldDate('tyreStorage.detail.plannedSwap', tyreSet.plannedSwapOn)}</p>
          <p>{field('tyreStorage.detail.dimension', tyreSet.dimension)}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('tyreStorage.detail.eventTimeline')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {(tyreSet.events ?? []).map((event) => (
            <div key={event.id} className="rounded-md border p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <StatusBadge status={event.eventType} />
                <span className="text-muted-foreground">
                  {formatDateTime(event.occurredAt)}
                </span>
              </div>
              {event.note ? <p className="mt-2">{event.note}</p> : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

type TyreSetActionDialogHostProps = {
  action: ActionKind | null
  canInspect: boolean
  canWrite: boolean
  onClose: () => void
  tyreSet: TyreSet
}

function tyreSetActionNeedsWorkshopLocale(action: ActionKind): boolean {
  return action === 'check-in' || action === 'check-out' || action === 'inspect'
}

function TyreSetActionDialogHost({
  action,
  canInspect,
  canWrite,
  onClose,
  tyreSet,
}: TyreSetActionDialogHostProps) {
  if (!action) return null
  const isAllowed = action === 'inspect' ? canInspect : canWrite
  if (!isAllowed) return null

  const dialog = (
    <TyreSetActionDialog
      key={action}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      tyreSetId={tyreSet.id}
      action={action}
      currentLocationId={tyreSet.locationId}
      vehicleId={tyreSet.vehicleId}
      customerId={tyreSet.customerId}
      initialMeasurement={tyreSet.latestMeasurement ?? undefined}
    />
  )

  if (tyreSetActionNeedsWorkshopLocale(action)) {
    return <LazyNamespaceContentGate namespaces={['workshop']}>{dialog}</LazyNamespaceContentGate>
  }

  return dialog
}

function canInspectTyreSet(
  action: ReturnType<typeof createTyreSetTyreMeasurementAction>,
  role: string | undefined,
  tyreSet: TyreSet | undefined,
): boolean {
  return action.isAllowedForRole(role) && Boolean(tyreSet && action.isEnabled(tyreSet))
}

function TyreSetDetailLoading() {
  const { t } = useTranslation('inventory')
  return <DetailSkeleton label={t('tyreStorage.detail.loading')} />
}

function TyreSetDetailLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation(['errors', 'common'])
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        onRetry()
      }}
    >
      <p role="alert" className="text-sm text-destructive">
        {t('errors:generic.unexpected')}
      </p>
      <Button type="submit" variant="outline">
        {t('common:actions.retry')}
      </Button>
    </form>
  )
}

type TyreSetDetailViewProps = {
  tyreSet: TyreSet
  role: string | undefined
  canWrite: boolean
  canInspect: boolean
  activeAction: ActionKind | null
  onCloseAction: () => void
  editOpen: boolean
  setEditOpen: (open: boolean) => void
  setAction: (action: ActionKind) => void
  navigate: ReturnType<typeof useNavigate>
  currentSearch: string
}

function TyreSetDetailView({
  tyreSet,
  role,
  canWrite,
  canInspect,
  activeAction,
  onCloseAction,
  editOpen,
  setEditOpen,
  setAction,
  navigate,
  currentSearch,
}: TyreSetDetailViewProps) {
  const printRef = useRef<HTMLDivElement>(null)

  return (
    <div className="space-y-6 tyre-set-detail">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .tyre-set-detail, .tyre-set-detail * { visibility: visible; }
          .tyre-set-detail .no-print { display: none !important; }
          .tyre-set-print-tag {
            display: block !important;
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            padding: 24px;
          }
        }
        .tyre-set-print-tag { display: none; }
      `}</style>

      <TyreSetHeader
        tyreSet={tyreSet}
        role={role}
        runContext={{ navigate, currentSearch }}
        setEditOpen={setEditOpen}
        setAction={setAction}
      />

      <div className="flex flex-col gap-6">
        <LazyNamespaceContentGate namespaces={['workshop']}>
          <LatestTyreReport measurement={tyreSet.latestMeasurement} />
        </LazyNamespaceContentGate>
        <TyreSetStorageDetails tyreSet={tyreSet} />
      </div>

      <div ref={printRef} className="tyre-set-print-tag">
        <h1 className="text-xl font-semibold">{String(tyreSet.customerName ?? '')}</h1>
        <p>{tyreSet.vehiclePlate ?? ''}</p>
        <p className="font-medium">{tyreSet.label}</p>
        <p>{tyreSet.season}</p>
        <p>{tyreSet.binLabel ?? ''}</p>
      </div>

      <TyreSetActionDialogHost
        action={activeAction}
        canInspect={canInspect}
        canWrite={canWrite}
        onClose={onCloseAction}
        tyreSet={tyreSet}
      />

      {canWrite ? (
        <TyreSetFormDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          customerId={tyreSet.customerId}
          vehicleId={tyreSet.vehicleId}
          existing={tyreSet}
        />
      ) : null}
    </div>
  )
}

export default function TyreSetDetailPage() {
  const { status: inventoryLocaleStatus, retry: retryInventoryLocale } =
    useLazyNamespaceBundleReady(['inventory'])
  const { id } = useParams<{ id: string }>()
  const { data: tyreSet, isLoading, isError, refetch } = useTyreSet(id)
  const [action, setAction] = useState<ActionKind | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const role = useAuthSession().data?.activeRole
  const canWrite = canWriteTyreSet(role)
  const canInspect = canRecordTyreMeasurement(role) && Boolean(tyreSet?.vehicleId)
  const isInspectionUrl = searchParams.get('action') === 'recordTyreMeasurement'
  const activeAction = isInspectionUrl && canInspect ? 'inspect' : action
  const closeAction = () => {
    setAction(null)
    if (isInspectionUrl) {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          next.delete('action')
          return next
        },
        { replace: true },
      )
    }
  }

  if (inventoryLocaleStatus === 'loading') return <DetailSkeleton />
  if (inventoryLocaleStatus === 'failed') {
    return <LocaleBundleLoadFailed onRetry={retryInventoryLocale} />
  }
  if (isLoading) return <TyreSetDetailLoading />
  if (isError || !tyreSet) return <TyreSetDetailLoadError onRetry={() => void refetch()} />

  return (
    <TyreSetDetailView
      tyreSet={tyreSet}
      role={role}
      canWrite={canWrite}
      canInspect={canInspect}
      activeAction={activeAction}
      onCloseAction={closeAction}
      editOpen={editOpen}
      setEditOpen={setEditOpen}
      setAction={setAction}
      navigate={navigate}
      currentSearch={searchParams.toString()}
    />
  )
}
