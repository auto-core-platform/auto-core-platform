import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { downloadTyreReceiptPdf, requestTyreReceipt, uploadTyreReceiptSignature } from '@/api/tyre-receipt'
import { getErrorCode } from '@/lib/error-utils'
import { triggerBlobDownload } from '@/lib/download'

export type TyreReceiptPhase = 'idle' | 'working' | 'failed'

export type TyreReceiptEventState = {
  phase: TyreReceiptPhase
  /** The PDF is generated: signing is closed. */
  frozen: boolean
  signed: boolean
  /** 409 TYRE_RECEIPT_LEGAL_TEXT_MISSING: the action stays disabled. */
  legalMissing: boolean
}

const IDLE: TyreReceiptEventState = { phase: 'idle', frozen: false, signed: false, legalMissing: false }
const MAX_POLLS = 20
const MAX_DELAY_MS = 3_000

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

/** Asks again until the worker is done (the request is idempotent). */
async function generateUntilReady(tyreSetId: string, eventId: string, pollMs: number) {
  let delay = pollMs
  for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
    const receipt = await requestTyreReceipt(tyreSetId, eventId)
    if (receipt.status === 'READY') return receipt
    await wait(delay)
    delay = Math.min(delay * 1.5, MAX_DELAY_MS)
  }
  throw new Error('Receipt generation timed out')
}

function openPdf(blob: Blob, fileName: string) {
  const url = window.URL.createObjectURL(blob)
  // Not 'noopener': that feature makes window.open always return null. A blob URL is same-origin, so detach manually.
  const opened = window.open(url, '_blank')
  window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000)
  if (opened) opened.opener = null
  else triggerBlobDownload(blob, fileName)
}

type Options = {
  /** `tyre.set.check_in`: generate and sign. Without it (TECH) only the frozen file can be opened. */
  canGenerate: boolean
  /** Delay before the first re-ask while the PDF is PENDING. */
  pollMs?: number
}

/** One controller per set page: the card, the timeline rows and Cmd+K share its state. */
export function useTyreReceipt(tyreSetId: string, { canGenerate, pollMs = 750 }: Options) {
  const { t } = useTranslation('inventory')
  const [states, setStates] = useState<Record<string, TyreReceiptEventState>>({})
  const [signEventId, setSignEventId] = useState<string | null>(null)

  const patch = useCallback((eventId: string, next: Partial<TyreReceiptEventState>) => {
    setStates((previous) => ({ ...previous, [eventId]: { ...(previous[eventId] ?? IDLE), ...next } }))
  }, [])

  const print = useCallback(
    async (eventId: string) => {
      patch(eventId, { phase: 'working' })
      try {
        if (canGenerate) {
          const receipt = await generateUntilReady(tyreSetId, eventId, pollMs)
          patch(eventId, { frozen: true, signed: receipt.signed })
        }
        openPdf(await downloadTyreReceiptPdf(tyreSetId, eventId), `einlagerungsschein-${eventId}.pdf`)
        patch(eventId, { phase: 'idle' })
      } catch (error) {
        if (getErrorCode(error) === 'TYRE_RECEIPT_LEGAL_TEXT_MISSING') {
          patch(eventId, { phase: 'idle', legalMissing: true })
          return
        }
        patch(eventId, { phase: 'failed' })
      }
    },
    [canGenerate, patch, pollMs, tyreSetId],
  )

  const submitSignature = useCallback(
    async (eventId: string, input: { signerName: string; png: Blob }) => {
      try {
        await uploadTyreReceiptSignature(tyreSetId, eventId, input)
        patch(eventId, { signed: true })
        toast.success(t('tyreStorage.receipt.signSaved'))
        setSignEventId(null)
      } catch (error) {
        if (getErrorCode(error) === 'TYRE_RECEIPT_FROZEN') {
          patch(eventId, { frozen: true })
          toast.error(t('tyreStorage.receipt.frozenToast'))
          setSignEventId(null)
          return
        }
        toast.error(t('tyreStorage.receipt.signFailed'))
      }
    },
    [patch, t, tyreSetId],
  )

  return {
    stateOf: (eventId: string): TyreReceiptEventState => states[eventId] ?? IDLE,
    print,
    submitSignature,
    signEventId,
    openSign: setSignEventId,
    closeSign: () => setSignEventId(null),
  }
}

export type TyreReceiptController = ReturnType<typeof useTyreReceipt>
