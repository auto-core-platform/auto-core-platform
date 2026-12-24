import {
  deleteWorkshopCheckInMedia,
  uploadWorkshopCheckInMedia,
  type WorkshopCheckInMedia,
} from '@/api/workshop-check-in'
import { CHECK_IN_OFFLINE_UPLOAD_RETRY_DELAYS_MS } from './check-in-offline-constants'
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
import type { CheckInSendTurn } from './check-in-send'

export type PhotoQueueUploadContext = {
  scope: CheckInOfflineScope
  /** Uploads wait for a running draft save and the other way round. */
  sendTurn?: CheckInSendTurn
  getExpectedRevision: () => number
  onRevisionChange: (revision: number) => void
  onRefreshRevision: () => Promise<number | undefined>
  onUploaded: (media: WorkshopCheckInMedia) => void
  isPaused: () => boolean
  onAuthError?: (refusal: UploadRefusal) => void
  /** The check-in was completed elsewhere: the server takes none of the queued photos any more. */
  onCompleted?: () => void
  onRejected?: () => void
  /** After each pass, also the timer-driven retries: rows may have changed state. */
  onPassSettled?: () => void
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
    const removed = await deleteWorkshopCheckInMedia(context.scope.orderId, media.id, revision)
    if (!removed) return revision
    context.sendTurn?.noteRevision(revision)
    context.onRevisionChange(removed.revision)
    return removed.revision
  } catch {
    // Show the photo again, so it can be removed by hand.
    removedUploadIds.delete(media.id)
    context.onUploaded(media)
    return revision
  }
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

/** Not signed in any more, or not allowed: the queue pauses until the user has solved it. */
export type UploadRefusal = 401 | 403

function readUploadRefusal(error: unknown): UploadRefusal | null {
  const status = readHttpStatus(error)
  return status === 401 || status === 403 ? status : null
}

function isUploadConflict(error: unknown): boolean {
  return readErrorCode(error) === 'CHECK_IN_CONFLICT'
}

/** The API will never accept these bytes: retrying cannot help, the photo must be retaken. */
function isRejectedUploadError(error: unknown): boolean {
  return (
    readErrorCode(error) === 'CHECK_IN_MEDIA_INVALID' || readHttpStatus(error) === 413
  )
}

function isRetryableUploadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return true
  }
  return readUploadRefusal(error) === null
}

function pickNextRunnable(
  items: CheckInQueuedPhotoRecord[],
): CheckInQueuedPhotoRecord[] {
  const now = Date.now()
  return items
    .filter((item) => item.status !== 'uploading' && item.status !== 'rejected')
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

function rememberSentRevision(previous: number | null | undefined, revision: number): number | null {
  if (previous === undefined) return revision
  return previous === revision ? previous : null
}

/**
 * One upload attempt. The revision is stored on the device first, so a replay after a dropped tab knows whether
 * an earlier attempt moved it: only then does `replayedFrom` name the revision a 200 stands for.
 */
async function recordAndUpload(context: PhotoQueueUploadContext, item: CheckInQueuedPhotoRecord, revision: number) {
  const earlier = item.sentRevision
  item.sentRevision = rememberSentRevision(earlier, revision)
  await upsertQueuedPhoto({ ...item, status: 'uploading' })
  const uploaded = await uploadWorkshopCheckInMedia(context.scope.orderId, {
    file: new File([item.blob], item.fileName, { type: item.mimeType }),
    clientUploadId: item.clientUploadId,
    expectedRevision: revision,
    purpose: 'CHECK_IN',
  }).catch((error: unknown) => {
    // A refused upload moved nothing.
    if (isUploadConflict(error)) item.sentRevision = undefined
    throw error
  })
  return { ...uploaded, revision, replayedFrom: earlier === revision ? revision : null }
}

/**
 * A photo overwrites no draft field, so a 409 is retried at once from the refetched revision, and after that like a
 * network error. It never stops the queue or asks the user.
 */
async function uploadFromLatest(context: PhotoQueueUploadContext, item: CheckInQueuedPhotoRecord, known: number) {
  const revision = context.sendTurn?.revision(known) ?? known
  try {
    return await recordAndUpload(context, item, revision)
  } catch (error: unknown) {
    if (!isUploadConflict(error)) throw error
    const fresh = await context.onRefreshRevision()
    // A photo removed meanwhile must not be written to the queue again.
    if (typeof fresh !== 'number' || fresh === revision || removedUploadIds.has(item.clientUploadId)) throw error
    return recordAndUpload(context, item, fresh)
  }
}

/**
 * Errors that no automatic retry can solve. `stop` ends the pass (sign-in, completed check-in), `next` parks a
 * refused photo until the advisor removes it, null: retry later.
 */
async function settleFinalUploadError(
  item: CheckInQueuedPhotoRecord,
  error: unknown,
  context: PhotoQueueUploadContext,
): Promise<'stop' | 'next' | null> {
  const park = (status: 'failed' | 'rejected', lastErrorCode: string | null) =>
    upsertQueuedPhoto({
      ...item,
      status,
      attempts: item.attempts + 1,
      nextRetryAt: null,
      lastErrorCode,
    })
  const refusal = readUploadRefusal(error)
  if (refusal) {
    await park('failed', `HTTP_${refusal}`)
    context.onAuthError?.(refusal)
    return 'stop'
  }
  if (readErrorCode(error) === 'CHECK_IN_COMPLETED') {
    await park('failed', 'CHECK_IN_COMPLETED')
    context.onCompleted?.()
    return 'stop'
  }
  if (isRejectedUploadError(error)) {
    await park('rejected', readErrorCode(error))
    context.onRejected?.()
    return 'next'
  }
  return null
}

function notifyPassSettled(context: PhotoQueueUploadContext): void {
  context.onPassSettled?.()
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

/** The revision this pass last saw; uploads and deletes move it on. */
type QueuePass = { revision: number }

/** Sends one photo and takes it off the queue. Runs inside a send turn. */
async function sendQueuedPhoto(context: PhotoQueueUploadContext, item: CheckInQueuedPhotoRecord, pass: QueuePass) {
  // Removed while it waited for its turn: never sent.
  if (removedUploadIds.has(item.clientUploadId)) return
  const { media, httpStatus, revision: sentFrom, replayedFrom } = await uploadFromLatest(context, item, pass.revision)
  pass.revision = sentFrom
  sentUploadIds.add(item.clientUploadId)
  await deleteQueuedPhoto(item.clientUploadId)
  const removed = removedUploadIds.has(item.clientUploadId)

  if (httpStatus === 201) {
    context.sendTurn?.noteRevision(pass.revision)
    if (!removed) context.onUploaded(media)
    pass.revision += 1
    context.onRevisionChange(pass.revision)
  } else {
    // A replayed upload answers 200: an earlier, unanswered attempt had already moved the revision.
    if (replayedFrom !== null) context.sendTurn?.noteRevision(replayedFrom)
    if (!removed) context.onUploaded(media)
    pass.revision = (await context.onRefreshRevision()) ?? pass.revision
  }
  if (removed) pass.revision = await discardRemovedUpload(context, media, pass.revision)
}

/** Marks a queued photo as uploading; `false` when the user removed it meanwhile. */
async function claimQueuedPhoto(item: CheckInQueuedPhotoRecord): Promise<boolean> {
  if (removedUploadIds.has(item.clientUploadId)) return false
  await upsertQueuedPhoto({ ...item, status: 'uploading' })
  if (!removedUploadIds.has(item.clientUploadId)) return true
  await deleteQueuedPhoto(item.clientUploadId)
  return false
}

/** `false` stops the pass: the user has to sign in again, or the check-in is completed. */
async function uploadQueuedPhoto(
  context: PhotoQueueUploadContext,
  scopeKey: string,
  item: CheckInQueuedPhotoRecord,
  pass: QueuePass,
): Promise<boolean> {
  if (!(await claimQueuedPhoto(item))) return true
  trackInFlightUpload(scopeKey, item.clientUploadId, true)
  try {
    const send = () => sendQueuedPhoto(context, item, pass)
    await (context.sendTurn ? context.sendTurn.run(send) : send())
  } catch (error: unknown) {
    if (removedUploadIds.has(item.clientUploadId)) return true
    const final = await settleFinalUploadError(item, error, context)
    if (final === 'stop') return false
    if (final === null) await keepForRetry(context, scopeKey, item, error)
  } finally {
    trackInFlightUpload(scopeKey, item.clientUploadId, false)
  }
  return true
}

export async function processCheckInPhotoQueue(
  context: PhotoQueueUploadContext,
): Promise<void> {
  // Offline uploads would only use up the retry attempts.
  if (context.isPaused() || navigator.onLine === false) {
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
    const pass: QueuePass = { revision: context.getExpectedRevision() }
    for (const item of pickNextRunnable(queued)) {
      if (context.isPaused()) {
        return
      }
      const goOn = await uploadQueuedPhoto(context, scopeKey, item, pass)
      if (!goOn) return
    }

    const afterPass = await listQueuedPhotosForScope(context.scope)
    // One that fell due during this pass counts too: its timer may have been replaced by an earlier one.
    const waiting = afterPass.filter(
      (item) =>
        item.nextRetryAt &&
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
    notifyPassSettled(context)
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
