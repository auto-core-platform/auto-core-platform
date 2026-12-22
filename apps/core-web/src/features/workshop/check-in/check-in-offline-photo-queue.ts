import {
  deleteWorkshopCheckInMedia,
  uploadWorkshopCheckInMedia,
  type WorkshopCheckInMedia,
} from '@/api/workshop-check-in'
import { CHECK_IN_OFFLINE_UPLOAD_RETRY_DELAYS_MS } from './check-in-offline-constants'
import {
  currentCheckInRevision,
  noteCheckInRevision,
  resetCheckInRevisionLock,
  runWithCheckInRevision,
} from './check-in-revision-lock'
import {
  buildCheckInOfflineScopeKey,
  type CheckInOfflineScope,
} from './check-in-offline-scope'
import {
  clearPhotoQueueRetryDelays,
  deleteQueuedPhoto,
  listQueuedPhotosForScope,
  upsertQueuedPhoto,
  type CheckInQueuedPhotoRecord,
} from './check-in-offline-store'

export type PhotoQueueUploadContext = {
  scope: CheckInOfflineScope
  getExpectedRevision: () => number
  onRevisionChange: (revision: number) => void
  onRefreshRevision: () => Promise<number | undefined>
  onUploaded: (media: WorkshopCheckInMedia) => void
  isPaused: () => boolean
  onAuthError?: () => void
  onUploadConflict?: () => void
}

const retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const processingScopeKeys = new Set<string>()
const pendingRerunByScope = new Map<string, boolean>()
const inFlightUploadIdsByScope = new Map<string, Set<string>>()

/** Photos the user removed while they were queued; the processor must neither send nor re-queue them. */
const removedUploadIds = new Set<string>()
const sentUploadIds = new Set<string>()

/** True once the server has the photo, even while the queue list on screen still shows it. */
export function wasCheckInPhotoSent(clientUploadId: string): boolean {
  return sentUploadIds.has(clientUploadId)
}

export async function removeQueuedCheckInPhoto(
  clientUploadId: string,
): Promise<void> {
  removedUploadIds.add(clientUploadId)
  await deleteQueuedPhoto(clientUploadId)
}

/** An upload that finished after the user removed the photo is deleted on the server again. */
async function discardRemovedUpload(
  context: PhotoQueueUploadContext,
  media: WorkshopCheckInMedia,
  revision: number,
): Promise<number> {
  try {
    const removed = await deleteWorkshopCheckInMedia(
      context.scope.orderId,
      media.id,
      revision,
    )
    if (!removed) return revision
    noteCheckInRevision(context.scope.orderId, removed.revision)
    context.onRevisionChange(removed.revision)
    return removed.revision
  } catch {
    // Show the photo again, so it can be removed by hand.
    removedUploadIds.delete(media.id)
    context.onUploaded(media)
    return revision
  }
}

/** Marks a queued photo as uploading; `false` when the user removed it meanwhile. */
async function claimQueuedPhoto(item: CheckInQueuedPhotoRecord): Promise<boolean> {
  if (removedUploadIds.has(item.clientUploadId)) return false
  await upsertQueuedPhoto({ ...item, status: 'uploading' })
  if (!removedUploadIds.has(item.clientUploadId)) return true
  await deleteQueuedPhoto(item.clientUploadId)
  return false
}

/** Drops a sent photo from the queue and returns the check-in revision after it. */
async function settleUpload(
  context: PhotoQueueUploadContext,
  item: CheckInQueuedPhotoRecord,
  { media, httpStatus }: { media: WorkshopCheckInMedia; httpStatus: number },
  previous: number,
): Promise<void> {
  sentUploadIds.add(item.clientUploadId)
  await deleteQueuedPhoto(item.clientUploadId)
  const removed = removedUploadIds.has(item.clientUploadId)
  if (!removed) context.onUploaded(media)

  let revision = previous
  if (httpStatus === 201) {
    revision += 1
    noteCheckInRevision(context.scope.orderId, revision)
    context.onRevisionChange(revision)
  } else {
    revision = (await context.onRefreshRevision()) ?? revision
    noteCheckInRevision(context.scope.orderId, revision)
  }
  if (removed) await discardRemovedUpload(context, media, revision)
}

function trackInFlightUpload(
  scopeKey: string,
  clientUploadId: string,
  active: boolean,
): void {
  if (!active) {
    const set = inFlightUploadIdsByScope.get(scopeKey)
    set?.delete(clientUploadId)
    if (set && set.size === 0) {
      inFlightUploadIdsByScope.delete(scopeKey)
    }
    return
  }
  let set = inFlightUploadIdsByScope.get(scopeKey)
  if (!set) {
    set = new Set()
    inFlightUploadIdsByScope.set(scopeKey, set)
  }
  set.add(clientUploadId)
}

/** Upload ids owned by the current in-memory processor pass (manual retry must not reset these). */
export function getInFlightCheckInPhotoUploadIds(
  scopeKey: string,
): ReadonlySet<string> {
  return inFlightUploadIdsByScope.get(scopeKey) ?? new Set()
}

/** Test-only: release in-memory processor locks and retry timers between cases. */
export function resetCheckInPhotoQueueProcessorLocks(): void {
  for (const timer of retryTimers.values()) {
    clearTimeout(timer)
  }
  retryTimers.clear()
  processingScopeKeys.clear()
  pendingRerunByScope.clear()
  inFlightUploadIdsByScope.clear()
  removedUploadIds.clear()
  sentUploadIds.clear()
  resetCheckInRevisionLock()
}

function scheduleQueueRetry(
  scopeKey: string,
  delayMs: number,
  run: () => void,
): void {
  const existing = retryTimers.get(scopeKey)
  if (existing) {
    clearTimeout(existing)
  }
  if (delayMs <= 0) {
    run()
    return
  }
  retryTimers.set(
    scopeKey,
    setTimeout(() => {
      retryTimers.delete(scopeKey)
      run()
    }, delayMs),
  )
}

function readHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') {
    return null
  }
  if ('status' in error && typeof (error as { status?: unknown }).status === 'number') {
    return (error as { status: number }).status
  }
  return null
}

function readErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) {
    return null
  }
  return String((error as { code?: string }).code ?? '')
}

function isAuthUploadError(error: unknown): boolean {
  const status = readHttpStatus(error)
  return status === 401 || status === 403
}

function isUploadConflict(error: unknown): boolean {
  return readErrorCode(error) === 'CHECK_IN_CONFLICT'
}

function isRetryableUploadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return true
  }
  if (
    readErrorCode(error) === 'CHECK_IN_CONFLICT' ||
    readErrorCode(error) === 'CHECK_IN_COMPLETED'
  ) {
    return false
  }
  if (isAuthUploadError(error)) {
    return false
  }
  return true
}

function pickNextRunnable(
  items: CheckInQueuedPhotoRecord[],
): CheckInQueuedPhotoRecord[] {
  const now = Date.now()
  return items
    .filter((item) => item.status !== 'uploading')
    .filter((item) => !item.nextRetryAt || item.nextRetryAt <= now)
    .sort((left, right) => left.createdAt - right.createdAt)
}

function nextRetryDelayMs(attempts: number): number {
  return CHECK_IN_OFFLINE_UPLOAD_RETRY_DELAYS_MS[
    Math.min(attempts - 1, CHECK_IN_OFFLINE_UPLOAD_RETRY_DELAYS_MS.length - 1)
  ]
}

export function canScheduleAutomaticCheckInPhotoRetry(
  attempts: number,
): boolean {
  return attempts <= CHECK_IN_OFFLINE_UPLOAD_RETRY_DELAYS_MS.length
}

async function markUploadStopped(item: CheckInQueuedPhotoRecord, lastErrorCode: string): Promise<void> {
  await upsertQueuedPhoto({
    ...item,
    status: 'failed',
    attempts: item.attempts + 1,
    nextRetryAt: null,
    lastErrorCode,
  })
}

/** Keeps the photo for a later try and schedules one while automatic retries are left. */
async function keepForRetry(
  context: PhotoQueueUploadContext,
  scopeKey: string,
  item: CheckInQueuedPhotoRecord,
  error: unknown,
): Promise<void> {
  const attempts = item.attempts + 1
  const retryDelay = nextRetryDelayMs(attempts)
  const retryable = isRetryableUploadError(error)
  const scheduled = retryable && canScheduleAutomaticCheckInPhotoRetry(attempts)
  await upsertQueuedPhoto({
    ...item,
    status: retryable ? 'failed' : 'queued',
    attempts,
    nextRetryAt: scheduled ? Date.now() + retryDelay : null,
    lastErrorCode: readErrorCode(error),
  })
  if (scheduled) {
    scheduleQueueRetry(scopeKey, retryDelay, () => {
      void processCheckInPhotoQueue(context)
    })
  }
}

/** `false` stops the pass: the user has to sign in again or resolve a conflict first. */
async function handleUploadFailure(
  context: PhotoQueueUploadContext,
  scopeKey: string,
  item: CheckInQueuedPhotoRecord,
  error: unknown,
): Promise<boolean> {
  if (removedUploadIds.has(item.clientUploadId)) return true
  if (isAuthUploadError(error)) {
    await markUploadStopped(item, `HTTP_${readHttpStatus(error) ?? 401}`)
    context.onAuthError?.()
    return false
  }
  if (isUploadConflict(error)) {
    await markUploadStopped(item, 'CHECK_IN_CONFLICT')
    context.onUploadConflict?.()
    return false
  }
  await keepForRetry(context, scopeKey, item, error)
  return true
}

/**
 * Sends one queued photo while holding the revision lock. `false` stops the pass (sign-in or conflict).
 */
async function uploadQueuedPhoto(
  context: PhotoQueueUploadContext,
  scopeKey: string,
  item: CheckInQueuedPhotoRecord,
): Promise<boolean> {
  if (!(await claimQueuedPhoto(item))) return true
  trackInFlightUpload(scopeKey, item.clientUploadId, true)
  const revision = currentCheckInRevision(context.scope.orderId, context.getExpectedRevision())

  try {
    const file = new File([item.blob], item.fileName, { type: item.mimeType })
    const { media, httpStatus } = await uploadWorkshopCheckInMedia(
      context.scope.orderId,
      {
        file,
        clientUploadId: item.clientUploadId,
        expectedRevision: revision,
        purpose: 'CHECK_IN',
      },
    )
    await settleUpload(context, item, { media, httpStatus }, revision)
  } catch (error: unknown) {
    return handleUploadFailure(context, scopeKey, item, error)
  } finally {
    trackInFlightUpload(scopeKey, item.clientUploadId, false)
  }
  return true
}

export async function processCheckInPhotoQueue(
  context: PhotoQueueUploadContext,
): Promise<void> {
  if (context.isPaused()) {
    return
  }

  const scopeKey = buildCheckInOfflineScopeKey(context.scope)
  if (processingScopeKeys.has(scopeKey)) {
    pendingRerunByScope.set(scopeKey, true)
    return
  }
  processingScopeKeys.add(scopeKey)

  try {
    const queued = await listQueuedPhotosForScope(context.scope)
    for (const item of pickNextRunnable(queued)) {
      if (context.isPaused()) {
        return
      }
      const goOn = await runWithCheckInRevision(context.scope.orderId, () =>
        uploadQueuedPhoto(context, scopeKey, item),
      )
      if (!goOn) return
    }

    const afterPass = await listQueuedPhotosForScope(context.scope)
    const waiting = afterPass.filter(
      (item) =>
        item.nextRetryAt &&
        item.nextRetryAt > Date.now() &&
        (item.status === 'failed' || item.status === 'queued'),
    )
    if (waiting.length > 0) {
      const minWait = Math.min(
        ...waiting.map((item) => item.nextRetryAt as number),
      )
      scheduleQueueRetry(scopeKey, minWait - Date.now(), () => {
        void processCheckInPhotoQueue(context)
      })
    }
  } finally {
    processingScopeKeys.delete(scopeKey)
    if (pendingRerunByScope.get(scopeKey)) {
      pendingRerunByScope.delete(scopeKey)
      void processCheckInPhotoQueue(context)
    }
  }
}

export async function flushPhotoQueueRetries(
  scope: CheckInOfflineScope,
  context: Omit<PhotoQueueUploadContext, 'scope'>,
): Promise<void> {
  const scopeKey = buildCheckInOfflineScopeKey(scope)
  await clearPhotoQueueRetryDelays(
    scope,
    getInFlightCheckInPhotoUploadIds(scopeKey),
  )
  await processCheckInPhotoQueue({ ...context, scope })
}
