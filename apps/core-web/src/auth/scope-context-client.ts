import type { QueryKey } from '@tanstack/react-query'
import * as Sentry from '@sentry/react'

import { fetchWithAuth } from '@/api/client'
import { fetchWithRateLimitRetry } from '@/api/rate-limit-wait'
import type { components } from '@/api/generated/openapi'
import {
  SCOPE_CONTEXT_HANDSHAKE_PATH,
  SCOPE_CONTEXT_HEADER,
  SCOPE_CONTEXT_LOGOUT_PATH,
  SCOPE_CONTEXT_SESSION_LINEAGE_STORAGE_KEY,
} from '@/auth/scope-context.constants'

export type ValidatedScopeContext = {
  scopeContext: string
  scopeContextDigest: string
}

type Listener = () => void

type HandshakeResult =
  | { kind: 'same'; context: ValidatedScopeContext }
  | { kind: 'external-scope'; context: ValidatedScopeContext; previousDigest: string }
  | { kind: 'session'; context: ValidatedScopeContext }
  | { kind: 'failed' }
  | { kind: 'superseded' }

type ScopeContextClientState = {
  context: ValidatedScopeContext | null
  quarantined: boolean
  /** User must tap "Liste aktualisieren" after external-scope or a failed handshake. */
  explicitRefreshRequired: boolean
  /** Stays set after external-scope until explicit refresh; lifecycle `same` must not lift quarantine. */
  pendingExternalScopeAck: boolean
  protectedGeneration: number
  episodeCounter: number
  continuityDigest: string | null
  /** The handshake failed after its retries; with no validated scope yet, lists show an error with retry. */
  handshakeFailed: boolean
}

function createStore(initial: ScopeContextClientState) {
  let state = initial
  const listeners = new Set<Listener>()

  return {
    getState: () => state,
    setState(partial: Partial<ScopeContextClientState>) {
      state = { ...state, ...partial }
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: Listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const store = createStore({
  context: null,
  quarantined: true,
  explicitRefreshRequired: false,
  pendingExternalScopeAck: false,
  protectedGeneration: 0,
  episodeCounter: 0,
  continuityDigest: null,
  handshakeFailed: false,
})

/** Every digest this client has held; only a key ending in one of these is a scope-scoped cursor-list key. */
const issuedScopeDigests = new Set<string>()
store.subscribe(() => {
  const digest = store.getState().context?.scopeContextDigest
  if (digest) issuedScopeDigests.add(digest)
})

let handshakeInFlight: Promise<HandshakeResult> | null = null
let handshakeEpoch = 0

function bumpHandshakeEpoch(): number {
  handshakeEpoch += 1
  return handshakeEpoch
}

function applyHandshakeState(epochAtStart: number, partial: Partial<ScopeContextClientState>): boolean {
  if (epochAtStart !== handshakeEpoch) return false
  store.setState(partial)
  return true
}

function readHandshakeBody(body: components['schemas']['ScopeContextHandshakeResponseDto']): ValidatedScopeContext {
  return { scopeContext: body.scopeContext, scopeContextDigest: body.scopeContextDigest }
}

/** For tests and the provider: installs a fixed SC without calling the API. */
export function seedValidatedScopeContextForTests(context: ValidatedScopeContext, continuityDigest = context.scopeContextDigest) {
  store.setState({
    context,
    quarantined: false,
    explicitRefreshRequired: false,
    pendingExternalScopeAck: false,
    continuityDigest,
  })
}

export function resetScopeContextClientForTests() {
  handshakeInFlight = null
  handshakeEpoch = 0
  store.setState({
    context: null,
    quarantined: true,
    explicitRefreshRequired: false,
    pendingExternalScopeAck: false,
    protectedGeneration: 0,
    episodeCounter: 0,
    continuityDigest: null,
    handshakeFailed: false,
  })
  issuedScopeDigests.clear()
}

export function subscribeScopeContextClient(listener: Listener) {
  return store.subscribe(listener)
}

function getValidatedScopeContext(): ValidatedScopeContext | null {
  return store.getState().context
}

export function getScopeContextDigest(): string | undefined {
  return getValidatedScopeContext()?.scopeContextDigest
}

/**
 * Rebinds a scope-scoped cursor-list key (`[...base, digest]`) to the digest from the latest successful handshake.
 * Any other list key is returned unchanged.
 */
export function listQueryKeyForCurrentDigest(queryKey: QueryKey, digest = getScopeContextDigest()): QueryKey {
  const last = queryKey.at(-1)
  if (!digest || typeof last !== 'string' || !issuedScopeDigests.has(last)) return queryKey
  return [...queryKey.slice(0, -1), digest] as QueryKey
}

export function getProtectedGeneration(): number {
  return store.getState().protectedGeneration
}

export function getCursorEpisodeCounter(): number {
  return store.getState().episodeCounter
}

export function isScopeContextQuarantined(): boolean {
  return store.getState().quarantined
}

export function isScopeExplicitRefreshRequired(): boolean {
  return store.getState().explicitRefreshRequired
}

/** True while no scope was ever validated and the handshake gave up: lists cannot load and must say so. */
export function isScopeHandshakeBlocking(): boolean {
  const { context, handshakeFailed } = store.getState()
  return context === null && handshakeFailed
}

export function scopeContextReadyForCursorList(): boolean {
  return store.getState().context !== null
}

/** Bumps late-result fencing generation without disabling active queries. */
export function bumpProtectedScopeGeneration() {
  const { protectedGeneration } = store.getState()
  store.setState({ protectedGeneration: protectedGeneration + 1 })
}

/** Lifecycle resync: quarantine protected data until the next successful handshake. */
export function invalidateProtectedScopeContext() {
  bumpProtectedScopeGeneration()
  store.setState({ quarantined: true })
}

export function bumpCursorEpisodeCounter() {
  store.setState({ episodeCounter: store.getState().episodeCounter + 1 })
}

export function scopeContextHeaderValue(): string | undefined {
  return getValidatedScopeContext()?.scopeContext
}

/** Request init carrying the validated scope context, for list reads outside the cursor client (offset fallbacks). */
export function withScopeContextHeader(init: RequestInit = {}): RequestInit {
  const scopeContext = scopeContextHeaderValue()
  if (!scopeContext) return init
  const headers = new Headers(init.headers)
  headers.set(SCOPE_CONTEXT_HEADER, scopeContext)
  return { ...init, headers }
}

export function shouldDiscardScopeEcho(echoedDigest: string | undefined, observedGeneration: number): boolean {
  if (observedGeneration !== store.getState().protectedGeneration) return true
  if (echoedDigest === undefined) return false
  const validated = store.getState().context?.scopeContextDigest
  if (validated === undefined) return true
  return echoedDigest !== validated
}

/**
 * Hold lists until "Liste aktualisieren", which handshakes first: after a response echoed a scope its request did not
 * send, or after a list spent its handshake budget and still gets a scope error.
 */
export function latchScopeExplicitRefresh(): void {
  store.setState({ quarantined: true, explicitRefreshRequired: true, pendingExternalScopeAck: true })
}

/**
 * Site or tenant switch: lists stay quarantined until the new scope is in. The tab that switched accepts the result as
 * its explicit refresh, so its next list request sends the new scope; in another tab the result keeps an external-scope
 * quarantine until "Liste aktualisieren". Always a new (forced) handshake: a flight that started before the switch
 * answers for the previous scope and must not lift the switch's hold.
 */
export async function rescopeAfterContextSwitch(initiatedHere: boolean): Promise<void> {
  // ADR-0038 §9: a tenant or site switch starts a new recovery episode (budget, auth block and offset latch reset).
  bumpCursorEpisodeCounter()
  invalidateProtectedScopeContext()
  const result = await handshakeFollowingNewerFlight({ force: true })
  if (initiatedHere && result.kind !== 'failed' && result.kind !== 'superseded') {
    acceptQuarantinedScopeForExplicitRefresh()
  }
}

/**
 * Handshake whose outcome may be taken over by a newer one (focus, another tab, a switch): a `superseded` result follows
 * the flight that superseded it, so the caller acts on the scope that is now current instead of giving up.
 */
export async function handshakeFollowingNewerFlight(options?: { force?: boolean }): Promise<HandshakeResult> {
  const result = await handshakeScopeContext(options)
  if (result.kind !== 'superseded') return result
  return handshakeScopeContext()
}

/** User tapped "Liste aktualisieren" while quarantined after an external-scope handshake. */
export function acceptQuarantinedScopeForExplicitRefresh(): void {
  store.setState({
    quarantined: false,
    explicitRefreshRequired: false,
    pendingExternalScopeAck: false,
  })
}

/**
 * Handshake before an explicit list refresh while quarantined. Returns false when the handshake fails or a newer
 * handshake supersedes it, so only the current handshake may lift quarantine or repopulate rows.
 */
export async function handshakeBeforeExplicitListRefresh(): Promise<boolean> {
  const { quarantined, explicitRefreshRequired } = store.getState()
  if (!quarantined && !explicitRefreshRequired) return true
  const result = await handshakeScopeContext({ force: true })
  if (result.kind === 'failed' || result.kind === 'superseded') return false
  acceptQuarantinedScopeForExplicitRefresh()
  return true
}

function broadcastSessionLineageToOtherTabs(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SCOPE_CONTEXT_SESSION_LINEAGE_STORAGE_KEY, String(Date.now()))
  } catch {
    // Private mode or quota; the local tab already applied lifecycle.
  }
}

class HandshakeHttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super(`scope-context handshake failed (${status})`)
    this.status = status
  }
}

async function postHandshake(
  epochAtStart: number,
): Promise<components['schemas']['ScopeContextHandshakeResponseDto']> {
  const response = await fetchWithRateLimitRetry(
    SCOPE_CONTEXT_HANDSHAKE_PATH,
    { method: 'POST' },
    () => epochAtStart === handshakeEpoch,
  )
  if (!response.ok) throw new HandshakeHttpError(response.status)
  return response.json() as Promise<components['schemas']['ScopeContextHandshakeResponseDto']>
}

/** Three attempts with backoff (about 2 s in total) before a handshake counts as failed. */
export const HANDSHAKE_RETRY_DELAYS_MS = [500, 1500] as const

/** 4xx answers (401, 403) do not recover by repeating the request. */
function isRetryableHandshakeError(error: unknown): boolean {
  return !(error instanceof HandshakeHttpError) || error.status >= 500
}

async function postHandshakeWithRetry(epochAtStart: number) {
  for (const delay of HANDSHAKE_RETRY_DELAYS_MS) {
    try {
      return await postHandshake(epochAtStart)
    } catch (error) {
      if (!isRetryableHandshakeError(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, delay))
      // A newer handshake owns the outcome: stop without another request.
      if (epochAtStart !== handshakeEpoch) throw error
    }
  }
  return postHandshake(epochAtStart)
}

/** Starts the handshake again after the user tapped "Erneut versuchen" on a list that could not get its scope. */
export async function retryScopeHandshake(): Promise<void> {
  store.setState({ handshakeFailed: false })
  // The retry is the user's explicit refresh: success lifts the quarantine the failed handshake latched.
  await handshakeBeforeExplicitListRefresh()
}

type HandshakeOutcome = Exclude<HandshakeResult, { kind: 'failed' } | { kind: 'superseded' }>

function applyHandshakeOutcome(
  epochAtStart: number,
  outcome: HandshakeOutcome,
  continuityDigest: string,
  quarantinedAtStart: boolean,
) {
  const state = store.getState()
  const base = { continuityDigest, context: outcome.context, handshakeFailed: false }

  if (outcome.kind === 'session') {
    const pending = state.pendingExternalScopeAck
    const applied = applyHandshakeState(epochAtStart, {
      ...base,
      quarantined: pending,
      explicitRefreshRequired: pending,
      pendingExternalScopeAck: pending,
    })
    if (applied) bumpCursorEpisodeCounter()
    return
  }

  if (outcome.kind === 'external-scope' || state.pendingExternalScopeAck) {
    applyHandshakeState(epochAtStart, {
      ...base,
      quarantined: true,
      explicitRefreshRequired: true,
      pendingExternalScopeAck: true,
      ...(outcome.kind === 'external-scope' ? { protectedGeneration: state.protectedGeneration + 1 } : {}),
    })
    return
  }

  const lifecycleQuarantine = !quarantinedAtStart && state.quarantined
  applyHandshakeState(epochAtStart, {
    ...base,
    quarantined: lifecycleQuarantine,
    // A later `same` result without a held quarantine leaves nothing for "Liste aktualisieren" to lift.
    explicitRefreshRequired: lifecycleQuarantine,
    pendingExternalScopeAck: false,
  })
}

function classifyHandshake(
  previous: ValidatedScopeContext | null,
  next: ValidatedScopeContext,
  previousContinuity: string | null,
  nextContinuity: string,
): HandshakeOutcome {
  if (!previous) return { kind: 'session', context: next }
  if (previousContinuity !== nextContinuity) return { kind: 'session', context: next }
  if (previous.scopeContextDigest !== next.scopeContextDigest) {
    return { kind: 'external-scope', context: next, previousDigest: previous.scopeContextDigest }
  }
  return { kind: 'same', context: next }
}

export async function handshakeScopeContext(options?: { force?: boolean }): Promise<HandshakeResult> {
  if (handshakeInFlight && !options?.force) return handshakeInFlight

  const epochAtStart = bumpHandshakeEpoch()
  const flight = (async (): Promise<HandshakeResult> => {
    const quarantinedAtStart = store.getState().quarantined
    const previous = store.getState().context
    const previousContinuity = store.getState().continuityDigest
    let body: components['schemas']['ScopeContextHandshakeResponseDto']
    try {
      body = await postHandshakeWithRetry(epochAtStart)
    } catch (error) {
      // A newer handshake owns the outcome; a late failure of this one must not latch an error over its scope.
      if (epochAtStart !== handshakeEpoch) return { kind: 'superseded' }
      // Without any validated scope a later background success must load the lists on its own (no pending ack).
      const hadScope = store.getState().context !== null
      applyHandshakeState(epochAtStart, {
        quarantined: true,
        explicitRefreshRequired: true,
        pendingExternalScopeAck: hadScope,
        handshakeFailed: true,
      })
      // Only the failure that leaves lists without a scope is reported; lifecycle failures with a scope are not.
      if (!hadScope) Sentry.captureException(error)
      return { kind: 'failed' }
    }

    if (epochAtStart !== handshakeEpoch) return { kind: 'superseded' }

    const next = readHandshakeBody(body)
    const continuity = body.continuityDigest ?? next.scopeContextDigest
    const outcome = classifyHandshake(previous, next, previousContinuity, continuity)

    applyHandshakeOutcome(epochAtStart, outcome, continuity, quarantinedAtStart)
    return outcome
  })()

  handshakeInFlight = flight
  void flight.finally(() => {
    if (handshakeInFlight === flight) handshakeInFlight = null
  })
  return flight
}

/** A handshake already in flight must not write its body after a session wipe, and later callers must not join it. */
function abandonInFlightHandshake() {
  bumpHandshakeEpoch()
  handshakeInFlight = null
}

export async function logoutScopeContextLineage(): Promise<void> {
  abandonInFlightHandshake()
  try {
    await fetchWithAuth(SCOPE_CONTEXT_LOGOUT_PATH, { method: 'POST' })
  } catch {
    // Fail closed on the server when reachable; offline sign-out still clears the client.
  }
  // Focus or online can start a handshake while the logout POST is pending.
  abandonInFlightHandshake()
  invalidateProtectedScopeContext()
  store.setState({
    context: null,
    continuityDigest: null,
    explicitRefreshRequired: false,
    pendingExternalScopeAck: false,
  })
  bumpCursorEpisodeCounter()
}

export function applyUserSessionLifecycle() {
  abandonInFlightHandshake()
  store.setState({
    handshakeFailed: false,
    context: null,
    continuityDigest: null,
    explicitRefreshRequired: false,
    pendingExternalScopeAck: false,
  })
  invalidateProtectedScopeContext()
  bumpCursorEpisodeCounter()
  broadcastSessionLineageToOtherTabs()
}

export { SCOPE_CONTEXT_HEADER }
