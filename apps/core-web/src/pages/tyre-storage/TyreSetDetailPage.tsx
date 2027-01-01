import { isMechanicProfile, type Access } from '@/access/access'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatTyreSetStatusLabel } from '@/lib/i18n/enum-labels'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useTyreSet, type TyreSet } from '@/api/tyre-storage'
import { normalizeApiError } from '@/api/api-error'
import { useAccess } from '@/access/use-access'
import { useMySites, type MeSite } from '@/api/sites'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createTyreSetDetailActions,
  createTyreSetTyreMeasurementAction,
  type TyreSetDetailActionContext,
  type TyreSetRowActionContext,
} from '@/features/actions/tyre-set-row-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useTyreSetMediaList } from '@/api/tyre-measurements'
import { TyreReport } from '@/features/tyre-report/TyreReport'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { viennaToday } from '@/lib/remaining-days'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import {
  canCheckInTyreSet,
  canCheckOutTyreSet,
  canDisposeTyreSet,
  canMoveTyreSet,
  canRecordTyreMeasurement,
  canWriteTyreSet,
} from '@/features/actions/action-role-predicates'
import { TyreSetActionDialog } from '@/features/tyre-storage/TyreSetActionDialog'
import { TyreDisposalCard } from '@/features/tyre-storage/disposal/TyreDisposalCard'
import { TyreDisposeDialog } from '@/features/tyre-storage/disposal/TyreDisposeDialog'
import { TyreSetMoreMenu } from '@/features/tyre-storage/disposal/TyreSetMoreMenu'
import { tyreOutboundWarning } from '@/features/tyre-storage/tyre-outbound-warning'
import { TyreSetEventLine } from '@/features/tyre-storage/TyreSetEventLine'
import { TyreSetEinlagernFlow } from '@/features/tyre-storage/TyreSetEinlagernFlow'
import { TyreSetFeeAction } from '@/features/tyre-storage/TyreSetFeeAction'
import { TyreSetDetailLoadError } from '@/features/tyre-storage/TyreSetDetailLoadError'
import { TyreSetNotFound } from '@/features/tyre-storage/TyreSetNotFound'
import { TyreSetFormDialog } from '@/features/tyre-storage/TyreSetFormDialog'
import { TyreSetRecordedData } from '@/features/tyre-storage/TyreSetRecordedData'
import { TyreSetSpecNotices } from '@/features/tyre-storage/TyreSetSpecNotices'
import { TyreSetStagingNote } from '@/features/tyre-storage/TyreSetStagingNote'
import { TyreReceiptActions } from '@/features/tyre-storage/receipt/TyreReceiptActions'
import { TyreReceiptCard } from '@/features/tyre-storage/receipt/TyreReceiptCard'
import { showsTimelineReceiptActions } from '@/features/tyre-storage/receipt/tyre-receipt-events'
import { useTyreReceiptPage, type TyreReceiptPage } from '@/features/tyre-storage/receipt/use-tyre-receipt-page'
import { TyreReplacementCard } from '@/features/tyre-storage/TyreReplacementCard'
import { useCustomerInformedContext } from '@/features/tyre-storage/use-customer-informed'
import { TyreSetPrintTag } from '@/features/tyre-storage/TyreSetPrintTag'
import { useTyreQrScanEnabled } from '@/features/tyre-qr/use-tyre-qr-scan-enabled'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'

type ActionKind = 'check-in' | 'check-out' | 'move' | 'dispose' | 'inspect'

type TyreSetHeaderProps = {
  tyreSet: TyreSet
  access: Access
  runContext: TyreSetRowActionContext
  setEditOpen: (open: boolean) => void
  setAction: (action: ActionKind) => void
}

function TyreSetInspectionAction({
  tyreSet,
  access,
  runContext,
}: {
  tyreSet: TyreSet
  access: Access
  runContext: TyreSetRowActionContext
}) {
  const { t } = useTranslation('workshop')
  const inspectionAction = createTyreSetTyreMeasurementAction(t)
  if (!canInspectTyreSet(inspectionAction, access, tyreSet)) return null

  return (
    <RegistryActionButton
      action={inspectionAction}
      record={tyreSet}
      runContext={runContext}
      access={access}
      className="min-h-11"
    />
  )
}

const RECORD_LINK_CLASS = 'inline-flex min-h-11 items-center text-primary underline underline-offset-2'

function TyreSetLinkedRecords({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation('inventory')
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-muted-foreground" data-testid="tyre-set-linked-records">
      {tyreSet.customerName ? (
        <>
          {tyreSet.customerId ? (
            <Link to={APP_ROUTE_PATHS.customerDetail.replace(':id', tyreSet.customerId)} className={RECORD_LINK_CLASS}>
              {tyreSet.customerName}
            </Link>
          ) : (
            <span>{tyreSet.customerName}</span>
          )}
          <span aria-hidden="true">·</span>
        </>
      ) : null}
      {tyreSet.vehicleId && tyreSet.vehiclePlate ? (
        <Link to={APP_ROUTE_PATHS.vehicleDetail.replace(':id', tyreSet.vehicleId)} className={RECORD_LINK_CLASS}>
          {tyreSet.vehiclePlate}
        </Link>
      ) : (
        <span>{tyreSet.vehiclePlate ?? t('shared.noVehicle')}</span>
      )}
      {tyreSet.customerPhone ? (
        <>
          <span aria-hidden="true">·</span>
          <a href={`tel:${tyreSet.customerPhone}`} className={RECORD_LINK_CLASS}>
            {tyreSet.customerPhone}
          </a>
          <CustomerOtherPhones phones={tyreSet.customerFurtherPhones} shown={[tyreSet.customerPhone]} callable />
        </>
      ) : null}
    </div>
  )
}

function TyreSetHeader({ tyreSet, access, runContext, setEditOpen, setAction }: TyreSetHeaderProps) {
  const { t } = useTranslation('inventory')
  const detailActions = useMemo(() => createTyreSetDetailActions(t), [t])
  const [editAction, printTagAction, checkInAction, checkOutAction, moveAction, disposeAction] =
    detailActions

  const { markInformed } = useCustomerInformedContext()
  const navigate = useNavigate()
  const detailContext: TyreSetDetailActionContext = useMemo(
    () => ({
      markInformed,
      navigate,
      openEdit: () => setEditOpen(true),
      printTag: () => window.print(),
      openAction: (kind) => setAction(kind),
    }),
    [markInformed, navigate, setAction, setEditOpen],
  )

  usePublishCurrentRecordActions('tyre_set', tyreSet, detailActions, detailContext, access, tyreSet.label)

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
          <p className="font-mono text-sm text-muted-foreground" data-testid="tyre-set-number">
            {tyreSet.number}
          </p>
          <TyreSetLinkedRecords tyreSet={tyreSet} />
          <TyreSetSpecNotices tyreSet={tyreSet} />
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
          access={access}
          variant="outline"
          className="min-h-11"
        />
        <LazyNamespaceContentGate namespaces={['workshop']}>
          <TyreSetInspectionAction tyreSet={tyreSet} access={access} runContext={runContext} />
        </LazyNamespaceContentGate>
        <RegistryActionButton
          action={printTagAction}
          record={tyreSet}
          runContext={detailContext}
          access={access}
          variant="outline"
          className="min-h-11"
        />
        <RegistryActionButton
          action={checkInAction}
          record={tyreSet}
          runContext={detailContext}
          access={access}
          variant="default"
          className="min-h-11"
        />
        <RegistryActionButton
          action={checkOutAction}
          record={tyreSet}
          runContext={detailContext}
          access={access}
          variant="default"
          className="min-h-11"
        />
        <RegistryActionButton
          action={moveAction}
          record={tyreSet}
          runContext={detailContext}
          access={access}
          variant="secondary"
          className="min-h-11"
        />
        <TyreSetFeeAction tyreSet={tyreSet} access={access} />
        <TyreSetMoreMenu action={disposeAction} tyreSet={tyreSet} context={detailContext} access={access} />
      </div>
    </div>
  )
}

function LatestTyreReport({ tyreSet }: { tyreSet: TyreSet }) {
  const measurement = tyreSet.latestMeasurement
  const { t } = useTranslation('workshop')
  const photos = useTyreSetMediaList(tyreSet.id, Boolean(measurement)).data
  const mediaUrls = Object.fromEntries((photos ?? []).flatMap((item) => (item.preview_url ? [[item.id, item.preview_url]] : [])))

  return (
    <section className="no-print order-2 md:order-1" aria-label={t('tyreReport.title')}>
      {measurement ? (
        <TyreReport measurement={measurement} mediaUrls={mediaUrls} />
      ) : (
        <TyreSetRecordedData tyreSet={tyreSet} />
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
  return latest ? viennaToday(new Date(latest)) : latest
}

function OwnerChangeLine({ event }: { event: NonNullable<TyreSet['events']>[number] }) {
  if (!event.previousOwnerName && !event.newOwnerName) return null
  return <p className="mt-2">{event.previousOwnerName} → {event.newOwnerName}</p>
}

function TyreSetStorageDetails({ tyreSet, receipt }: { tyreSet: TyreSet; receipt: TyreReceiptPage }) {
  const { t } = useTranslation('inventory')
  const emDash = t('shared.emDash')
  type DetailFieldKey =
    | 'tyreStorage.detail.bin'
    | 'tyreStorage.detail.location'
    | 'tyreStorage.detail.rim'
    | 'tyreStorage.detail.storedSince'
    | 'tyreStorage.detail.plannedSwap'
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
          <TyreSetStagingNote tyreSet={tyreSet} />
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
          {/* Without a measurement the recorded data above already shows the rim. */}
          {tyreSet.latestMeasurement ? <p>{field('tyreStorage.detail.rim', t(`tyreStorage.detail.rimType.${tyreSet.rimType ?? 'UNKNOWN'}`))}</p> : null}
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
              <TyreSetEventLine event={event} />
              {event.note ? <p className="mt-2">{event.note}</p> : null}
              <OwnerChangeLine event={event} />
              {event.workshopOrderId ? (
                <Link
                  to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', event.workshopOrderId)}
                  className={RECORD_LINK_CLASS}
                >
                  {t('tyreStorage.detail.openOrder')}
                </Link>
              ) : null}
              {receipt.enabled && showsTimelineReceiptActions(event, receipt.latestEventId, tyreSet.status === 'IN_STORAGE') ? (
                <div className="mt-2">
                  <TyreReceiptActions
                    tyreSetId={tyreSet.id}
                    eventId={event.id}
                    controller={receipt.controller}
                    access={receipt.access}
                    testIdPrefix={`tyre-receipt-event-${event.id}`}
                  />
                </div>
              ) : null}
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
  access: Access
  onClose: () => void
  tyreSet: TyreSet
}

const ACTION_PERMITTED: Record<Exclude<ActionKind, 'inspect'>, (access: Access) => boolean> = {
  'check-in': canCheckInTyreSet,
  'check-out': canCheckOutTyreSet,
  move: canMoveTyreSet,
  dispose: canDisposeTyreSet,
}

function isTyreSetActionAllowed(action: ActionKind, canInspect: boolean, access: Access): boolean {
  return action === 'inspect' ? canInspect : ACTION_PERMITTED[action](access)
}

function tyreSetActionNeedsWorkshopLocale(action: ActionKind): boolean {
  return action === 'check-in' || action === 'check-out' || action === 'inspect'
}

function TyreSetActionDialogHost({
  action,
  canInspect,
  access,
  onClose,
  tyreSet,
}: TyreSetActionDialogHostProps) {
  if (!action || !isTyreSetActionAllowed(action, canInspect, access)) return null

  if (action === 'dispose') return <TyreDisposeDialog tyreSet={tyreSet} onClose={onClose} />

  // The guided Einlagern flow reads swap settings and workshop orders, which a technician cannot (AUT-4182).
  const floor = isMechanicProfile(access)
  if (action === 'check-in' && tyreSet.vehicleId && !floor) {
    return <TyreSetEinlagernFlow open onOpenChange={(open) => { if (!open) onClose() }} existing={tyreSet} />
  }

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
      currentSet={tyreSet}
      vehicleId={tyreSet.vehicleId}
      customerId={tyreSet.customerId}
      initialMeasurement={tyreSet.latestMeasurement ?? undefined}
      season={tyreSet.season}
      lastMeasuredAt={tyreSet.latestMeasurement?.measuredAt}
      outboundWarning={tyreOutboundWarning(action, tyreSet)}
      owner={tyreSet}
      floor={floor}
    />
  )

  if (tyreSetActionNeedsWorkshopLocale(action)) {
    return <LazyNamespaceContentGate namespaces={['workshop']}>{dialog}</LazyNamespaceContentGate>
  }

  return dialog
}

function siteNameForSet(sites: MeSite[] | undefined, siteId: string): string | undefined {
  return sites?.find((site) => site.id === siteId)?.name
}

function canInspectTyreSet(
  action: ReturnType<typeof createTyreSetTyreMeasurementAction>,
  access: Access,
  tyreSet: TyreSet | undefined,
): boolean {
  return action.isAllowed(access) && Boolean(tyreSet && action.isEnabled(tyreSet))
}

function TyreSetDetailLoading() {
  const { t } = useTranslation('inventory')
  return <DetailSkeleton label={t('tyreStorage.detail.loading')} />
}

/** A missing set is final (AUT-4189); every other failure can be tried again. */
function TyreSetDetailFailure({ id, error, onRetry }: { id: string | undefined; error: unknown; onRetry: () => void }) {
  if (id && normalizeApiError(error)?.status === 404) return <TyreSetNotFound id={id} />
  return <TyreSetDetailLoadError onRetry={onRetry} />
}

type TyreSetDetailViewProps = {
  tyreSet: TyreSet
  siteName: string | undefined
  access: Access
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
  siteName,
  access,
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
  const qrEnabled = useTyreQrScanEnabled()
  const receipt = useTyreReceiptPage(tyreSet, access)
  return (
    <div className="space-y-6 tyre-set-detail">
      <TyreSetHeader
        tyreSet={tyreSet}
        access={access}
        runContext={{ navigate, currentSearch }}
        setEditOpen={setEditOpen}
        setAction={setAction}
      />

      <div className="flex flex-col gap-6">
        <TyreReplacementCard tyreSet={tyreSet} />
        <LazyNamespaceContentGate namespaces={['workshop']}>
          <LatestTyreReport tyreSet={tyreSet} />
        </LazyNamespaceContentGate>
        {canWrite ? <TyreDisposalCard tyreSet={tyreSet} access={access} /> : null}
        <TyreReceiptCard receipt={receipt} tyreSetId={tyreSet.id} inStorage={tyreSet.status === 'IN_STORAGE'} />
        <TyreSetStorageDetails tyreSet={tyreSet} receipt={receipt} />
      </div>

      <TyreSetPrintTag tyreSet={tyreSet} siteName={siteName} qrEnabled={qrEnabled} />

      <TyreSetActionDialogHost
        action={activeAction}
        canInspect={canInspect}
        access={access}
        onClose={onCloseAction}
        tyreSet={tyreSet}
      />

      {canWrite ? (
        <TyreSetFormDialog
          open={editOpen}
          onOpenChange={setEditOpen}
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
  const { data: tyreSet, isLoading, isError, error, refetch } = useTyreSet(id)
  const [action, setAction] = useState<ActionKind | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const access = useAccess()
  const { data: sites } = useMySites()
  const canWrite = canWriteTyreSet(access)
  const canInspect = canRecordTyreMeasurement(access) && Boolean(tyreSet?.vehicleId)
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
  if (isError || !tyreSet) return <TyreSetDetailFailure id={id} error={error} onRetry={() => void refetch()} />

  return (
    <TyreSetDetailView
      tyreSet={tyreSet}
      siteName={siteNameForSet(sites, tyreSet.siteId)}
      access={access}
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
