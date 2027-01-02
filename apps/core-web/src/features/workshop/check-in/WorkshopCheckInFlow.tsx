import { orderPathAfterCheckIn } from '@/features/workshop/repair-order/repair-order-param'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import type { CheckInSignaturePadHandle } from './CheckInSignaturePad'
import { Link, useNavigate } from 'react-router-dom'
import { CheckInAddendumSection } from './CheckInAddendumSection'
import { CheckInCompleteButton } from './CheckInCompleteButton'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import { createRetryCheckInCreateAction } from '@/features/actions/page-control-actions'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { generateId } from '@/lib/id'
import { useWorkshopOrder } from '@/api/workshop'
import {
  useCompleteWorkshopCheckIn,
  useCreateWorkshopCheckIn,
  useUploadWorkshopCheckInMedia,
  useWorkshopCheckIn,
  useWorkshopCheckInInspection,
  useWorkshopCheckInMedia,
  type WorkshopCheckInInspection,
  type WorkshopCheckInMedia,
} from '@/api/workshop-check-in'
import { waitForInspectionSave } from '@/api/workshop-check-in-inspection-save'
import { describeWorkshopCheckInError, resolveWorkshopCheckInErrorCode } from './check-in-errors'
import { CheckInSaveIndicator } from './CheckInSaveIndicator'
import { CheckInVehicleStep } from './CheckInVehicleStep'
import { CheckInConditionStep } from './CheckInConditionStep'
import { useCheckInPhotoCapture } from './useCheckInPhotoCapture'
import { TyreMeasurementSection } from '@/features/tyre-report/TyreMeasurementSection'
import type { TyreMeasurementFormState } from '@/features/tyre-report/TyreMeasurementForm'
import { CheckInReviewStep } from './CheckInReviewStep'
import { createSignatureInk } from './signature-ink'
import { checkInSignatureBasis } from './check-in-signature-basis'
import { CheckInFooterReasonLine, checkInCompletionGate, checkInFooterDescription } from './CheckInFooterReason'
import { useCheckInDraftAutosave } from './useCheckInDraftAutosave'
import { CheckInChecklistContext, useCheckInChecklistSync } from './useCheckInChecklistSync'
import { withChecklistAnswers } from './check-in-checklist'
import { useCompleteOnce } from './useCompleteOnce'
import { useColleagueChanges } from './useColleagueChanges'
import { CheckInConflictDialogHost } from './CheckInConflictDialogHost'
import { useCheckInConflict } from './useCheckInConflict'
import { useCheckInAbsence } from './useCheckInAbsence'
import { orderPrefillFrom, type CheckInDraftSnapshot } from './check-in-draft'
import { checkInCompleteBlocker } from './check-in-complete-blocker'
import { checkInPhotoState, liveSessionMedia } from './check-in-review-photos'
import {
  buildOrderOfflineScopeKey,
  clearPendingCheckInCreate,
  loadPendingCheckInCreate,
  savePendingCheckInCreate,
} from './check-in-offline-store'
import type { CheckInChecklistAnswers } from './check-in-offline-store'
import type { DraftBasis, LocalCheckInDraft } from './check-in-draft-sync'
import { useCheckInOffline, type CheckInHydrateConflict } from './useCheckInOffline'
import { useCheckInPhotoRemoval } from './useCheckInPhotoRemoval'
import { useCheckInQueuedMedia } from './useCheckInQueuedMedia'
import { splitQueuedPhotos } from './check-in-queued-photos'
import { useDropRefusedPhotoLinks } from './useDropRefusedPhotoLinks'
import { createCheckInSendTurn, isUnanswered } from './check-in-send'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { useAuthSession } from '@/api/auth-session'

const STEPS = ['vehicle', 'condition', 'review'] as const
type CheckInStep = (typeof STEPS)[number]

type Props = {
  orderId: string
}

/** A blocked "Weiter" only reveals the open-item errors; otherwise it advances. */
function attemptNext(blocked: boolean, markAttempted: (value: boolean) => void, advance: () => Promise<void>) {
  if (blocked) markAttempted(true)
  else void advance()
}

function canStartCheckIn(status: string | undefined) {
  return status === 'INTAKE' || status === 'IN_PROGRESS'
}

function CheckInStorageInfoPopover() {
  const { t } = useTranslation('workshop')
  return (
    <InfoHint label={t('checkIn.offline.storageEvictionHint')} data-testid="check-in-storage-eviction-info" align="end">
        {t('checkIn.offline.storageEvictionHint')}
      </InfoHint>
  )
}

type CheckInTyreStepProps = {
  checkInId: string
  orderId: string
  readOnly: boolean
  hidden: boolean
  onFormStateChange: (state: TyreMeasurementFormState) => void
  mediaList: WorkshopCheckInMedia[] | undefined
  localPreviewUrls: Record<string, string>
  queuedUploadIds: string[]
  onEnqueuePhoto: (file: File) => Promise<string>
  removedMediaIds: string[]
}

function CheckInTyreStep({
  checkInId,
  orderId,
  readOnly,
  hidden,
  onFormStateChange,
  mediaList,
  localPreviewUrls,
  queuedUploadIds,
  onEnqueuePhoto,
  removedMediaIds,
}: CheckInTyreStepProps) {
  const serverPreviews = Object.fromEntries(
    (mediaList ?? [])
      .filter((item) => item.preview_url)
      .map((item) => [item.id, item.preview_url as string]),
  )
  const mediaUrls = { ...serverPreviews, ...localPreviewUrls }

  return (
    <div hidden={hidden}>
      <TyreMeasurementSection
        parent={{ kind: 'check-in', id: checkInId }}
        orderId={orderId}
        readOnly={readOnly}
        onFormStateChange={onFormStateChange}
        mediaUrls={mediaUrls}
        pendingMediaIds={queuedUploadIds}
        onPhoto={onEnqueuePhoto}
        removedMediaIds={removedMediaIds}
      />
    </div>
  )
}

async function uploadPadSignature({
  signaturePad,
  orderId,
  revision,
  uploadMedia,
}: {
  signaturePad: CheckInSignaturePadHandle | null
  orderId: string
  revision: number
  uploadMedia: (args: {
    orderId: string
    file: File
    clientUploadId: string
    expectedRevision: number
    purpose: 'CHECK_IN_SIGNATURE'
  }) => Promise<{ id: string }>
}): Promise<string | null> {
  const blob = await signaturePad?.toPngBlob()
  if (!blob) return null
  const file = new File([blob], 'signature.png', { type: 'image/png' })
  const uploaded = await uploadMedia({
    orderId,
    file,
    clientUploadId: generateId(),
    expectedRevision: revision,
    purpose: 'CHECK_IN_SIGNATURE',
  })
  return uploaded.id
}

function getAcknowledgementLocale(language: string): 'en' | 'de' {
  return language.toLowerCase().startsWith('en') ? 'en' : 'de'
}

function useCheckInTyrePhotos(enqueueOfflinePhoto: (file: File, id: string) => Promise<unknown>) {
  const [localPreviewUrls, setLocalPreviewUrls] = useState<Record<string, string>>({})
  const previewUrlsRef = useRef(new Set<string>())

  useEffect(() => () => {
    for (const url of previewUrlsRef.current) URL.revokeObjectURL(url)
  }, [])

  const registerPreview = (mediaId: string, objectUrl: string) => {
    previewUrlsRef.current.add(objectUrl)
    setLocalPreviewUrls((previous) => ({ ...previous, [mediaId]: objectUrl }))
  }

  const onEnqueuePhoto = async (file: File) => {
    const id = generateId()
    await enqueueOfflinePhoto(file, id)
    const preview = URL.createObjectURL(file)
    previewUrlsRef.current.add(preview)
    setLocalPreviewUrls((previous) => ({ ...previous, [id]: preview }))
    return id
  }

  return { localPreviewUrls, registerPreview, onEnqueuePhoto }
}

function CheckInUnsavedTyreNotice({ show, message }: { show: boolean; message: string }) {
  if (!show) return null
  return <p role="alert" className="text-sm text-destructive">{message}</p>
}

function CheckInFlowMediaAlert({ show, error }: { show: boolean; error: unknown }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return (
    <p className="text-sm text-destructive" role="alert">
      {describeWorkshopCheckInError(error) || t('checkIn.media.loadError')}
    </p>
  )
}

function getSignaturePreviewUrl(media: WorkshopCheckInMedia[] | undefined, id: string | null): string | null {
  if (!id) return null
  return media?.find((item) => item.id === id)?.preview_url ?? null
}

function getCheckInMediaList(
  isError: boolean,
  serverMedia: WorkshopCheckInMedia[] | undefined,
  sessionMedia: WorkshopCheckInMedia[],
): WorkshopCheckInMedia[] {
  if (isError) return []
  const existing = serverMedia ?? []
  const checkInExisting = existing.filter((item) => item.purpose === 'CHECK_IN')
  const newSession = sessionMedia.filter(
    (item) => item.purpose === 'CHECK_IN' && !existing.some((s) => s.id === item.id),
  )
  return [...checkInExisting, ...newSession]
}

/** The signature covers what the screen shows, so sending a queued answer later is not a change. */
function answeredInspection(inspection: WorkshopCheckInInspection | undefined, answers: CheckInChecklistAnswers) {
  return inspection && { ...inspection, items: withChecklistAnswers(inspection.items, answers) }
}

function completionWaitMessageKey() {
  return navigator.onLine ? 'checkIn.errors.generic' : 'checkIn.complete.offline'
}

/**
 * Completion needs the checklist answers and the draft on the server, and a colleague's changes on the screen; undefined
 * while something is missing, `merged` when the page shows more now than the customer signed.
 */
async function flushForCompletion(
  flushChecklist: () => Promise<boolean>,
  flushDraft: () => Promise<number | 'merged' | undefined>,
  loadUnseen: (revision: number) => Promise<boolean>,
) {
  const revision = (await flushChecklist()) ? await flushDraft() : undefined
  if (typeof revision !== 'number') return revision
  return loadUnseen(revision).then(
    (changed) => (changed ? ('merged' as const) : revision),
    () => undefined,
  )
}

export function WorkshopCheckInFlow({ orderId }: Props) {
  const { t, i18n } = useTranslation('workshop')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const sessionQuery = useAuthSession()
  const orderQuery = useWorkshopOrder(orderId)
  const checkInIdRef = useRef<string | null>(null)
  const createStartedRef = useRef(false)
  const { conflict, openConflict, closeConflict, isConflictOpen } = useCheckInConflict()
  const [sendTurn] = useState(createCheckInSendTurn)
  const online = useOnlineStatus()
  const [nextAttempted, setNextAttempted] = useState(false)
  const [odometerPending, setOdometerPending] = useState(false)
  const localDraftRef = useRef<LocalCheckInDraft | null>(null)
  const latestDraftRef = useRef<CheckInDraftSnapshot | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const createCheckIn = useCreateWorkshopCheckIn()
  const completeCheckIn = useCompleteWorkshopCheckIn()
  const uploadCheckInMedia = useUploadWorkshopCheckInMedia()
  const signaturePadRef = useRef<CheckInSignaturePadHandle | null>(null)
  const [signedByName, setSignedByName] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const signatureInkRef = useRef(createSignatureInk())
  const signatureUnansweredRef = useRef(false)
  const [step, setStep] = useState<CheckInStep>('vehicle')
  const [tyreFormState, setTyreFormState] = useState({ isDirty: false, isSubmitting: false })
  const tyreMeasurementPending = tyreFormState.isDirty || tyreFormState.isSubmitting
  const [sessionMedia, setSessionMedia] = useState<
    import('@/api/workshop-check-in').WorkshopCheckInMedia[]
  >([])

  const checkInQuery = useWorkshopCheckIn(orderId, Boolean(orderQuery.data))
  const absence = useCheckInAbsence(checkInQuery.data)
  const [padHasInk, setPadHasInk] = useState(false)
  const inspectionQuery = useWorkshopCheckInInspection(
    orderId,
    Boolean(checkInQuery.data?.inspection_id),
  )
  const mediaQuery = useWorkshopCheckInMedia(
    orderId,
    Boolean(checkInQuery.data?.id),
  )

  const readOnly = checkInQuery.data?.status === 'COMPLETED'

  useEffect(() => {
    if (!checkInQuery.data) {
      return
    }
    if (checkInQuery.data.signed_by_name) {
      setSignedByName(checkInQuery.data.signed_by_name)
    }
    if (checkInQuery.data.status === 'COMPLETED') {
      setAcknowledged(true)
    }
  }, [checkInQuery.data])

  const offlineRef = useRef<ReturnType<typeof useCheckInOffline> | null>(null)
  const replaceDraftRef = useRef<
    (snapshot: CheckInDraftSnapshot, revision: number) => void
  >(() => {})

  const persistDraftLocally = useCallback(
    async (
      snapshot: CheckInDraftSnapshot,
      dirty: boolean,
      announce = false,
      baseRevision?: number,
      basis?: DraftBasis,
    ) => {
      if (!isConflictOpen()) localDraftRef.current = { draft: snapshot, basis }
      await offlineRef.current?.persistDraftLocally(snapshot, dirty, {
        announce,
        baseRevision,
        basis,
      })
    },
    [isConflictOpen],
  )

  const onServerDraftSaved = useCallback(
    async (syncedSnapshot: CheckInDraftSnapshot, revision: number) => {
      await offlineRef.current?.markDraftSynced(syncedSnapshot, revision)
    },
    [],
  )

  const refetchCheckInRef = useRef(checkInQuery.refetch)

  /** The page may show the server version while a conflict is open; the typed values are only in this ref then. */
  const keepLocalDraft = useCallback((basis: DraftBasis) => {
    if (isConflictOpen() || !latestDraftRef.current) return
    localDraftRef.current = { draft: latestDraftRef.current, basis }
  }, [isConflictOpen])

  const onRevisionConflict = useCallback(async (basis: DraftBasis) => {
    const result = await refetchCheckInRef.current()
    const fresh = result.data ?? null
    keepLocalDraft(basis)
    openConflict(fresh?.status === 'COMPLETED')
    return fresh
  }, [keepLocalDraft, openConflict])

  const pendingMediaIds = useCallback(async () => (await offlineRef.current?.pendingPhotoIds()) ?? [], [])

  const {
    draft,
    sendUnsent,
    replaceDraft,
    restoreLocalDraft,
    reapplyLocalDraft,
    settleWithoutServer,
    patchDraft,
    patchCondition,
    saveStatus,
    flushBeforeNavigate,
    forgetMedia,
  } = useCheckInDraftAutosave({
    orderId,
    record: checkInQuery.data,
    readOnly,
    onRevisionConflict,
    persistDraftLocally,
    onServerDraftSaved,
    orderPrefill: orderPrefillFrom(orderQuery.data),
    sendTurn,
    pendingMediaIds,
    givenUpMediaIds: () => checkInPhotoState(offlineRef.current?.queuedPhotos ?? [], mediaQuery).givenUp,
  })

  const onApplyLocalDraft = useCallback(
    (snapshot: CheckInDraftSnapshot, baseRevision: number, basis?: DraftBasis) => {
      localDraftRef.current = { draft: snapshot, basis }
      if (!restoreLocalDraft(localDraftRef.current, baseRevision)) openConflict(false)
    },
    [openConflict, restoreLocalDraft],
  )

  /** The server has a newer record than the draft stored on the device: asks only when both changed a field. */
  const onHydrateConflict = useCallback(
    ({ draft: snapshot, basis, serverBaseRevision }: CheckInHydrateConflict) => {
      if (!readOnly) {
        onApplyLocalDraft(snapshot, serverBaseRevision, basis)
        return
      }
      localDraftRef.current = { draft: snapshot, basis }
      openConflict(true)
    },
    [onApplyLocalDraft, openConflict, readOnly],
  )

  const onRevisionSynced = useCallback(() => {
    void checkInQuery.refetch()
  }, [checkInQuery.refetch])

  const onRefreshRevision = useCallback(async () => {
    const result = await checkInQuery.refetch()
    return result.data?.revision
  }, [checkInQuery.refetch])

  const onPhotoUploaded = useCallback(
    (media: WorkshopCheckInMedia) => {
      setSessionMedia((previous) =>
        previous.some((entry) => entry.id === media.id)
          ? previous.map((entry) => (entry.id === media.id ? media : entry))
          : [...previous, media],
      )
      void mediaQuery.refetch()
      sendUnsent()
    },
    [mediaQuery.refetch, sendUnsent],
  )

  const onPhotoRejected = useCallback(() => {
    toast.error(t('checkIn.media.rejected', { count: 1 }))
  }, [t])

  /** The dialog offers to discard what the server no longer takes. */
  const onCompletedRemotely = useCallback(() => {
    void refetchCheckInRef.current().finally(() => openConflict(true))
  }, [openConflict])

  const offline = useCheckInOffline({
    orderId,
    checkIn: checkInQuery.data,
    draft,
    serverRevision: checkInQuery.data?.revision ?? 1,
    readOnly,
    onApplyLocalDraft,
    onHydrateConflict,
    onRevisionSynced,
    onRefreshRevision,
    onPhotoUploaded,
    sendTurn,
    onPhotoRejected,
    onCompletedRemotely,
  })
  const { waitingPhotoIds, failedPhotoIds, rejectedPhotos, rejectedPhotoIds } = useMemo(
    () => splitQueuedPhotos(offline.queuedPhotos),
    [offline.queuedPhotos],
  )
  useDropRefusedPhotoLinks(draft, rejectedPhotoIds, patchDraft)
  const completion = useCompleteOnce()
  const colleagueChanges = useColleagueChanges({ orderId, revision: checkInQuery.data?.revision, turn: sendTurn })
  const removeRejectedPhotos = async () => {
    setSessionMedia((previous) => previous.filter((item) => !rejectedPhotoIds.includes(item.id)))
    await offline.removePhotos(rejectedPhotoIds)
  }
  const checklist = useCheckInChecklistSync({ orderId, turn: sendTurn, scope: offline.scope })
  const requiredChecksOpen = withChecklistAnswers(inspectionQuery.data?.items ?? [], checklist.answers).filter(
    (item) => item.is_required === true && item.passed === null,
  ).length
  const { localPreviewUrls, registerPreview, onEnqueuePhoto: handleEnqueueTyrePhoto } = useCheckInTyrePhotos(offline.enqueuePhoto)
  const photoCapture = useCheckInPhotoCapture({
    readOnly,
    onRegisterPreview: registerPreview,
    onQueuePhoto: offline.enqueuePhoto,
    onQueued: (item) => {
      setSessionMedia((previous) =>
        previous.some((entry) => entry.id === item.id) ? previous : [...previous, item],
      )
      void checkInQuery.refetch()
    },
  })
  useEffect(() => {
    refetchCheckInRef.current = checkInQuery.refetch
  }, [checkInQuery.refetch])

  useEffect(() => {
    offlineRef.current = offline
    replaceDraftRef.current = replaceDraft
  }, [offline, replaceDraft])

  useEffect(() => {
    latestDraftRef.current = draft
  }, [draft])

  useEffect(() => {
    if (!orderQuery.data || checkInQuery.isLoading) {
      return
    }
    if (checkInQuery.isError) {
      return
    }
    if (checkInQuery.data) {
      return
    }
    if (!canStartCheckIn(orderQuery.data.status)) {
      return
    }
    if (checkInIdRef.current || createStartedRef.current || createError) {
      return
    }
    const session = sessionQuery.data
    if (!session?.userId || !session.activeTenant?.id || !session.activeSiteId) {
      return
    }

    // Set synchronously: the id is only known after an async IndexedDB read, so a second effect run must not start another create.
    createStartedRef.current = true
    void (async () => {
      const siteId = session.activeSiteId as string
      const orderScopeKey = buildOrderOfflineScopeKey({
        userId: session.userId,
        tenantId: session.activeTenant.id,
        siteId,
        orderId,
      })
      const pending = await loadPendingCheckInCreate(orderScopeKey)
      const id = pending?.checkInId ?? generateId()
      checkInIdRef.current = id
      await savePendingCheckInCreate({
        orderScopeKey,
        userId: session.userId,
        tenantId: session.activeTenant.id,
        siteId,
        orderId,
        checkInId: id,
        createdAt: Date.now(),
      })
      try {
        await createCheckIn.mutateAsync({ orderId, checkInId: id })
        await clearPendingCheckInCreate(orderScopeKey)
      } catch (error: unknown) {
        const message = describeWorkshopCheckInError(error)
        const refetched = await checkInQuery.refetch()
        if (refetched.data) {
          setCreateError(null)
          await clearPendingCheckInCreate(orderScopeKey)
          return
        }
        toast.error(message)
        // Failed for real: release the guard; `createError` blocks a retry loop until the user clicks retry.
        createStartedRef.current = false
        setCreateError(message)
      }
    })()
  }, [
    checkInQuery.data,
    checkInQuery.isError,
    checkInQuery.isLoading,
    checkInQuery.refetch,
    createCheckIn,
    orderId,
    createError,
    orderQuery.data,
    sessionQuery.data,
  ])

  const photos = checkInPhotoState(offline.queuedPhotos, mediaQuery, photoCapture.preparingIds)

  const stepIndex = STEPS.indexOf(step)
  const vehicleLabel = formatVehicleLabel(orderQuery.data?.vehicle)
  const signaturePreviewUrl = getSignaturePreviewUrl(mediaQuery.data, checkInQuery.data?.signature_media_id ?? null)
  const checkInMedia = useMemo(
    () => getCheckInMediaList(mediaQuery.isError, mediaQuery.data, liveSessionMedia(sessionMedia, offline.queuedPhotos)),
    [mediaQuery.isError, mediaQuery.data, sessionMedia, offline.queuedPhotos],
  )

  const waitingPhotos = useMemo(
    () => offline.queuedPhotos.filter((photo) => photo.status !== 'rejected'),
    [offline.queuedPhotos],
  )
  const gallery = useCheckInQueuedMedia(waitingPhotos, checkInMedia, localPreviewUrls)
  const photoRemoval = useCheckInPhotoRemoval({
    orderId,
    queuedUploadIds: offline.queuedPhotos.map((photo) => photo.clientUploadId),
    serverMedia: mediaQuery.data,
    removeQueuedPhoto: offline.removeQueuedPhoto,
    flushDraft: flushBeforeNavigate,
    sendTurn,
    refetchRevision: onRefreshRevision,
    onDeleted: forgetMedia,
    onRemoved: async (mediaId) => {
      setSessionMedia((previous) => previous.filter((entry) => entry.id !== mediaId))
      await mediaQuery.refetch()
    },
  })

  if (checkInQuery.isError) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-destructive">
          {describeWorkshopCheckInError(checkInQuery.error)}
        </p>
        <Button
          data-action-exempt="ui-state"
          type="button"
          className="min-h-11"
          onClick={() => void checkInQuery.refetch()}
        >
          {t('checkIn.actions.retry')}
        </Button>
      </div>
    )
  }

  if (orderQuery.isLoading || checkInQuery.isLoading) {
    return (
      <div data-testid="check-in-loading">
        <DetailSkeleton label={t('checkIn.loading')} />
      </div>
    )
  }

  if (!orderQuery.data) {
    return (
      <p className="text-sm text-destructive">{t('checkIn.orderMissing')}</p>
    )
  }

  if (!canStartCheckIn(orderQuery.data.status) && !checkInQuery.data) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-destructive">{t('checkIn.errors.CHECK_IN_ORDER_STATUS')}</p>
        <Button asChild className="min-h-11">
          <Link to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)}>
            {t('checkIn.actions.backToOrder')}
          </Link>
        </Button>
      </div>
    )
  }

  if (!checkInQuery.data || !draft) {
    if (createError) {
      return (
        <div className="space-y-4" data-testid="check-in-create-error">
          <p className="text-sm text-destructive">{createError}</p>
          <CheckInRegistryButton
            createAction={createRetryCheckInCreateAction}
            recordId={orderId}
            enabled
            variant="default"
            showIcon={false}
            className="min-h-11"
            onRun={() => {
              setCreateError(null)
              checkInIdRef.current = null
              void checkInQuery.refetch()
            }}
          />
        </div>
      )
    }
    return (
      <div data-testid="check-in-loading">
        <DetailSkeleton label={t('checkIn.initializing')} />
      </div>
    )
  }

  const goToStep = async (next: CheckInStep) => {
    await flushBeforeNavigate()
    // The signature is compared with the checklist, so a running save has to land first.
    // Offline nothing lands, so the step change does not wait.
    if (navigator.onLine) await waitForInspectionSave(queryClient)
    setNextAttempted(false)
    setStep(next)
  }

  const { missingFields, nextBlocked, reason, uploadRefusal } = checkInCompletionGate({
    draft,
    requiredChecksOpen,
    acknowledged,
    signedByName,
    // Only the ink on the pad counts. A draft may name an uploaded signature, but not which version was signed.
    hasSignature: padHasInk,
    step,
    readOnly,
    online,
    odometerPending,
    photoBlock: photos.block,
    uploadRefusal: offline.uploadRefusal,
    absence,
  })

  const handleNext = () =>
    attemptNext(nextBlocked, setNextAttempted, () => goToStep(STEPS[stepIndex + 1]))

  const askToSignAgain = (message = t(absence.absent ? 'checkIn.absent.changed' : 'checkIn.complete.changed')) => {
    signaturePadRef.current?.clear()
    toast.error(message)
  }

  /** Someone else saved while the customer signed: loads their version, or every further try fails the same way. */
  const loadChangedCheckIn = async (error: unknown) => {
    const { data, isError } = await checkInQuery.refetch()
    if (isError || data?.status === 'COMPLETED') {
      toast.error(data?.status === 'COMPLETED' ? t('checkIn.errors.CHECK_IN_COMPLETED') : describeWorkshopCheckInError(error))
      return
    }
    // Without an answer to the signature upload, the newer version may be the own one.
    askToSignAgain(signatureUnansweredRef.current && !absence.absent ? t('checkIn.complete.changedUnknown') : undefined)
    signatureUnansweredRef.current = false
  }

  /** Uploads the signature and completes with it; false when the pad is empty. */
  const sendSigned = async (revision: number) => {
    const mediaId = await uploadPadSignature({
      signaturePad: signaturePadRef.current,
      orderId,
      revision,
      uploadMedia: uploadCheckInMedia.mutateAsync,
    }).catch((error: unknown) => {
      if (isUnanswered(error)) signatureUnansweredRef.current = true
      throw error
    })
    if (!mediaId) {
      toast.error(t('checkIn.errors.CHECK_IN_SIGNATURE_REQUIRED'))
      return false
    }

    // The upload moved the revision one up. Not the newest one: a colleague may have saved since, unseen by the signer.
    signatureUnansweredRef.current = false
    sendTurn.noteRevision(revision)
    const signedRevision = revision + 1

    const acknowledgementLocale = getAcknowledgementLocale(i18n.language)

    await completeCheckIn.mutateAsync({
      orderId,
      expectedRevision: signedRevision,
      signatureMediaId: mediaId,
      signedByName: signedByName.trim(),
      acknowledgementLocale,
    })
    sendTurn.noteRevision(signedRevision)
    return true
  }

  const sendWithoutCustomer = async (revision: number) => {
    if (!absence.reason) return false
    await completeCheckIn.mutateAsync({
      orderId,
      expectedRevision: revision,
      absenceReason: absence.reason,
      acknowledgementLocale: getAcknowledgementLocale(i18n.language),
    })
    sendTurn.noteRevision(revision)
    return true
  }

  const sendCompletion = (revision: number) =>
    absence.absent ? sendWithoutCustomer(revision) : sendSigned(revision)

  const handleComplete = async () => {
    const blocker = checkInCompleteBlocker({
      tyreMeasurementPending,
      draft,
      acknowledged,
      signedByName,
      hasSignature: signaturePadRef.current?.hasInk() ?? false,
      absence,
    })
    if (blocker) {
      toast.error(t(blocker.messageKey))
      if ('step' in blocker) setStep(blocker.step)
      return
    }

    const revision = await flushForCompletion(checklist.flush, flushBeforeNavigate, colleagueChanges.loadUnseen)
    if (revision === undefined) {
      toast.error(t(completionWaitMessageKey()))
      return
    }
    if (revision === 'merged') {
      askToSignAgain()
      return
    }

    try {
      if (!(await sendCompletion(revision))) return
      toast.success(t('checkIn.complete.success'))
      await checkInQuery.refetch()
      navigate(orderPathAfterCheckIn(orderId, absence.absent))
    } catch (error: unknown) {
      if (resolveWorkshopCheckInErrorCode(error) === 'CHECK_IN_CONFLICT') await loadChangedCheckIn(error)
      else toast.error(describeWorkshopCheckInError(error))
    }
  }

  return (
    <CheckInChecklistContext value={checklist}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 pb-10 pt-2">
        <PageHeader
          className="mb-0 gap-1"
          breadcrumbs={<p className="text-sm text-muted-foreground">{t('checkIn.flowLabel')}</p>}
          title={orderQuery.data.order_number}
          description={vehicleLabel}
          actions={
            <div className="flex items-center gap-1">
              <CheckInSaveIndicator
                held={odometerPending}
                status={saveStatus}
                offlineStatus={offline.localSaveStatus}
              />
              <CheckInStorageInfoPopover />
            </div>
          }
        />

        {readOnly && (
          <>
            <p
              className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
              role="status"
            >
              {t('checkIn.completedBanner')}
            </p>
            <CheckInAddendumSection orderId={orderId} cancelled={orderQuery.data.status === 'CANCELLED'} />
          </>
        )}

        {offline.draftExpiryWarning && (
          <p
            className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
            role="status"
            data-testid="check-in-draft-expiry-warning"
          >
            {t('checkIn.offline.draftExpiryWarning')}
          </p>
        )}

        <nav aria-label={t('checkIn.stepNavAria')} className="flex flex-wrap gap-2">
          {STEPS.map((id) => (
            <Button
              data-action-exempt="ui-state"
              key={id}
              type="button"
              variant={step === id ? 'default' : 'outline'}
              className="min-h-11"
              aria-current={step === id ? 'step' : undefined}
              disabled={nextBlocked && id !== 'vehicle'}
              onClick={() => void goToStep(id)}
            >
              {t(`checkIn.steps.${id}.nav`)}
            </Button>
          ))}
        </nav>

        {step === 'vehicle' && orderQuery.data?.vehicle?.id ? (
          <VehicleNoticeBanner vehicleId={orderQuery.data.vehicle.id} orderId={orderId} />
        ) : null}
        {step === 'vehicle' && (
          <CheckInVehicleStep
            orderId={orderId}
            vehicleId={orderQuery.data.vehicle_id}
            draft={draft}
            readOnly={readOnly}
            showChecklistErrors={nextAttempted}
            onPatch={patchDraft}
            onOdometerPendingChange={setOdometerPending}
            onPatchCondition={patchCondition}
          />
        )}
        <CheckInFlowMediaAlert
          show={step === 'condition' && mediaQuery.isError}
          error={mediaQuery.error}
        />
        {step === 'condition' && (
          <CheckInConditionStep
            orderId={orderId}
            draft={draft}
            readOnly={readOnly}
            expectedRevision={checkInQuery.data.revision}
            media={gallery.media}
            localPreviewUrls={gallery.previewUrls}
            onRemovePhoto={photoRemoval.remove}
            removingPhotoIds={photoRemoval.removingIds}
            capture={photoCapture}
            failedUploadIds={failedPhotoIds}
            onPatch={patchDraft}
            pendingUploadIds={waitingPhotoIds}
            onRetryUploads={offline.retryFailedUploads}
            rejected={{ photos: rejectedPhotos, onRemove: () => void removeRejectedPhotos() }}
          />
        )}
        <CheckInTyreStep
          hidden={step !== 'condition'}
          checkInId={checkInQuery.data.id}
          orderId={orderId}
          readOnly={readOnly}
          onFormStateChange={setTyreFormState}
          mediaList={mediaQuery.data}
          localPreviewUrls={localPreviewUrls}
          queuedUploadIds={waitingPhotoIds}
          onEnqueuePhoto={handleEnqueueTyrePhoto}
          removedMediaIds={photoRemoval.removedIds}
        />
        {step === 'review' && (
          <CheckInReviewStep
            orderId={orderId}
            orderNumber={orderQuery.data.order_number ?? orderId}
            vehicleLabel={vehicleLabel}
            draft={draft}
            record={checkInQuery.data}
            readOnly={readOnly}
            signedByName={signedByName}
            onSignedByNameChange={setSignedByName}
            acknowledged={acknowledged}
            onAcknowledgedChange={setAcknowledged}
            signaturePadRef={signaturePadRef}
            signaturePreviewUrl={signaturePreviewUrl}
            onInkChange={setPadHasInk}
            missing={missingFields}
            signatureInkRef={signatureInkRef}
            absence={absence}
            signatureBasis={checkInSignatureBasis(draft, answeredInspection(inspectionQuery.data, checklist.answers), [mediaQuery.data, sessionMedia], offline.queuedPhotos)}
            media={checkInMedia}
            localPreviewUrls={gallery.previewUrls}
            {...photos.summary}
          />
        )}

        <CheckInUnsavedTyreNotice
          show={step === 'review' && !readOnly && tyreMeasurementPending}
          message={t('tyreReport.unsavedCheckIn')}
        />
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <Button variant="outline" className="min-h-11" asChild>
            <Link to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)}>
              {t('checkIn.actions.exit')}
            </Link>
          </Button>
          <div className="flex flex-col items-end gap-2">
            <div className="flex flex-wrap justify-end gap-2">
              {stepIndex > 0 && (
                <Button
                  data-action-exempt="ui-state"
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => void goToStep(STEPS[stepIndex - 1])}
                >
                  {t('checkIn.actions.back')}
                </Button>
              )}
              {stepIndex < STEPS.length - 1 && (
                <Button
                  data-action-exempt="ui-state"
                  type="button"
                  className="min-h-11 aria-disabled:opacity-50"
                  data-testid="check-in-next"
                  aria-disabled={nextBlocked || undefined}
                  aria-describedby={reason ? 'check-in-footer-reason' : undefined}
                  onClick={handleNext}
                >
                  {t('checkIn.actions.next')}
                </Button>
              )}
              {step === 'review' && !readOnly && (
                <CheckInCompleteButton
                  orderId={orderId}
                  onComplete={() => void completion.start(handleComplete)}
                  disabled={completion.running || tyreMeasurementPending || reason !== null}
                  pending={completion.running}
                  describedBy={checkInFooterDescription(reason, uploadRefusal)}
                />
              )}
            </div>
            <CheckInFooterReasonLine
              reason={reason}
              uploadRefusal={uploadRefusal}
              orderId={orderId}
              onRetryUploads={offline.retryFailedUploads}
            />
          </div>
        </footer>

        <CheckInConflictDialogHost
          conflict={conflict}
          orderId={orderId}
          localDraftRef={localDraftRef}
          replaceDraft={replaceDraft}
          reapplyLocalDraft={reapplyLocalDraft}
          settleWithoutServer={settleWithoutServer}
          offline={offline}
          onClose={closeConflict}
        />
      </div>
    </CheckInChecklistContext>
  )
}
