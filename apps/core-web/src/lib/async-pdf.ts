import { getApiErrorBody } from '@/api/api-error'
import { fetchWithAuth } from '@/api/client'
import { getErrorMessage, getErrorMessageFromResponse } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export const DEFAULT_PDF_POLL_INTERVAL_MS = 500
export const DEFAULT_PDF_POLL_MAX_INTERVAL_MS = 5_000
export const DEFAULT_PDF_POLL_BACKOFF_MULTIPLIER = 1.5
export const DEFAULT_PDF_POLL_MAX_ATTEMPTS = 20
export const DEFAULT_PDF_POLL_TIMEOUT_MS = 60_000
export const DEFAULT_PDF_POLL_TIMEOUT_ERROR_MESSAGE =
  'PDF-Erstellung dauert zu lange. Bitte versuchen Sie es in Kürze erneut.'

export function isPdfNotReadyHttpStatus(status: number, message: string): boolean {
  return status === 404 && /not generated yet/i.test(message)
}

export async function readPdfDownloadError(
  response: Response,
  fallback: string,
): Promise<string> {
  return getErrorMessageFromResponse(response, fallback)
}

export interface PollPdfOptions {
  intervalMs?: number
  maxIntervalMs?: number
  backoffMultiplier?: number
  maxAttempts?: number
  timeoutMs?: number
  signal?: AbortSignal
  onPoll?: (attempt: number) => void
  checkGenerationFailed?: () => Promise<string | null>
  timeoutErrorMessage?: string
}

export interface GenerateAndDownloadPdfBlobOptions {
  postUrl: string
  getUrl: string
  signal?: AbortSignal
  onPoll?: (attempt: number) => void
  checkGenerationFailed?: () => Promise<string | null>
  intervalMs?: number
  maxIntervalMs?: number
  backoffMultiplier?: number
  maxAttempts?: number
  timeoutMs?: number
  timeoutErrorMessage?: string
  errorFallbackMessage?: string
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function resolvePollConfig(options: PollPdfOptions) {
  return {
    initialIntervalMs: options.intervalMs ?? DEFAULT_PDF_POLL_INTERVAL_MS,
    maxIntervalMs: options.maxIntervalMs ?? DEFAULT_PDF_POLL_MAX_INTERVAL_MS,
    backoffMultiplier:
      options.backoffMultiplier ?? DEFAULT_PDF_POLL_BACKOFF_MULTIPLIER,
    maxAttempts: options.maxAttempts ?? DEFAULT_PDF_POLL_MAX_ATTEMPTS,
    timeoutMs: options.timeoutMs ?? DEFAULT_PDF_POLL_TIMEOUT_MS,
    timeoutErrorMessage:
      options.timeoutErrorMessage ?? DEFAULT_PDF_POLL_TIMEOUT_ERROR_MESSAGE,
  }
}

async function tryFetchPdfAttempt(
  fetchPdf: () => Promise<Response>,
  attempt: number,
  options: PollPdfOptions,
): Promise<Blob | null> {
  options.onPoll?.(attempt)

  const failedMessage = await options.checkGenerationFailed?.()
  if (failedMessage) {
    throw new Error(failedMessage)
  }

  const response = await fetchPdf()
  if (response.ok) {
    return response.blob()
  }

  const data = (await response.json().catch(() => undefined)) as
    | ReturnType<typeof getApiErrorBody>
    | undefined
  if (
    response.status === 404 &&
    isPdfNotReadyHttpStatus(response.status, JSON.stringify(data ?? ''))
  ) {
    return null
  }

  throw new Error(
    getErrorMessage(
      { response: { status: response.status, data } },
      i18n.t('common:pdf.downloadFailed'),
    ),
  )
}

export async function pollUntilPdfBlob(
  fetchPdf: () => Promise<Response>,
  options: PollPdfOptions = {},
): Promise<Blob> {
  const {
    initialIntervalMs,
    maxIntervalMs,
    backoffMultiplier,
    maxAttempts,
    timeoutMs,
    timeoutErrorMessage,
  } = resolvePollConfig(options)
  const deadline = Date.now() + timeoutMs
  let currentInterval = initialIntervalMs

  for (
    let attempt = 1;
    attempt <= maxAttempts && Date.now() < deadline;
    attempt += 1
  ) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const blob = await tryFetchPdfAttempt(fetchPdf, attempt, options)
    if (blob) {
      return blob
    }

    if (attempt < maxAttempts) {
      await sleep(currentInterval, options.signal)
      currentInterval = Math.min(currentInterval * backoffMultiplier, maxIntervalMs)
    }
  }

  throw new Error(timeoutErrorMessage)
}

export async function generateAndDownloadPdfBlob(
  options: GenerateAndDownloadPdfBlobOptions,
): Promise<Blob> {
  const response = await fetchWithAuth(options.postUrl, {
    method: 'POST',
    signal: options.signal,
  })

  if (!response.ok) {
    const message = await readPdfDownloadError(
      response,
      options.errorFallbackMessage ?? i18n.t('common:pdf.generationFailed'),
    )
    throw new Error(message)
  }

  const body = (await response.json().catch(() => ({}))) as {
    mode?: 'cached' | 'enqueued' | 'generated'
  }

  const fetchPdf = () =>
    fetchWithAuth(options.getUrl, {
      headers: { Accept: 'application/pdf' },
      cache: 'no-store',
      signal: options.signal,
    })

  if (body.mode === 'cached') {
    const getResponse = await fetchPdf()
    if (!getResponse.ok) {
      const message = await readPdfDownloadError(
        getResponse,
        options.errorFallbackMessage ?? i18n.t('common:pdf.downloadFailed'),
      )
      throw new Error(message)
    }
    return getResponse.blob()
  }

  return pollUntilPdfBlob(fetchPdf, {
    intervalMs: options.intervalMs,
    maxIntervalMs: options.maxIntervalMs,
    backoffMultiplier: options.backoffMultiplier,
    maxAttempts: options.maxAttempts,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    onPoll: options.onPoll,
    checkGenerationFailed: options.checkGenerationFailed,
    timeoutErrorMessage: options.timeoutErrorMessage,
  })
}

export async function downloadPdfFromGetUrl(
  url: string,
  options?: { poll?: boolean; pollOptions?: PollPdfOptions },
): Promise<Blob> {
  const fetchPdf = () =>
    fetchWithAuth(url, {
      headers: { Accept: 'application/pdf' },
      cache: 'no-store',
      signal: options?.pollOptions?.signal,
    })

  if (options?.poll) {
    return pollUntilPdfBlob(fetchPdf, options.pollOptions)
  }

  const response = await fetchPdf()
  if (!response.ok) {
    throw new Error(await readPdfDownloadError(response, i18n.t('common:pdf.downloadFailed')))
  }
  return response.blob()
}
