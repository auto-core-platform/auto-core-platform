import { useSyncExternalStore } from 'react'

import { fetchWithAuth } from './client'

/**
 * AUT-4434: the sign-in calls wait out a 429 and try again, so the page does not end up blank.
 * The waits are kept here, so one notice can say what the page is waiting for.
 */
export const RATE_LIMIT_MAX_RETRIES = 3
const DEFAULT_WAIT_SECONDS = 5
/** The API's limit window is one minute; a longer wait is never needed. */
const MAX_WAIT_SECONDS = 60

const waits = new Set<{ until: number }>()
const changes = new EventTarget()
const emit = () => changes.dispatchEvent(new Event('change'))

function subscribe(listener: () => void) {
  changes.addEventListener('change', listener)
  return () => changes.removeEventListener('change', listener)
}

function latestWaitEnd(): number | null {
  return waits.size === 0 ? null : Math.max(...[...waits].map((wait) => wait.until))
}

/** End time (epoch ms) of the running wait, or null while nothing waits. */
export function useRateLimitWaitEnd(): number | null {
  return useSyncExternalStore(subscribe, latestWaitEnd)
}

function retryAfterSeconds(response: Response): number {
  const seconds = Number(response.headers?.get('Retry-After') ?? '')
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_WAIT_SECONDS
  return Math.min(seconds, MAX_WAIT_SECONDS)
}

function waitSeconds(seconds: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const wait = { until: Date.now() + seconds * 1000 }
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      waits.delete(wait)
      emit()
    }
    const onAbort = () => {
      finish()
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      finish()
      resolve()
    }, seconds * 1000)
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)
    waits.add(wait)
    emit()
  })
}

/**
 * `fetchWithAuth` that repeats a 429 after its `Retry-After`. After the last retry the 429 is returned.
 * `isStillWanted` stops the repeat when a newer request has taken over during the wait.
 */
export async function fetchWithRateLimitRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  isStillWanted: () => boolean = () => true,
): Promise<Response> {
  const send = () => (init === undefined ? fetchWithAuth(input) : fetchWithAuth(input, init))
  let response = await send()
  for (let retry = 0; retry < RATE_LIMIT_MAX_RETRIES && response.status === 429; retry += 1) {
    await waitSeconds(retryAfterSeconds(response), init?.signal)
    if (!isStillWanted()) break
    response = await send()
  }
  return response
}
