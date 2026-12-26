import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cancelRegisterPayment, openRegisterPayment } from '@/api/register-payments'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'

type Opened = { registerId: string; id: string; tseAvailable: boolean }

/**
 * The open movement of the dialog: started when a register is chosen (the law asks for the start at once) and
 * cancelled when the dialog closes or the register changes. `keep` stops the cancel once money is being booked.
 */
export function useRegisterMovement(siteId: string, registerId: string | undefined, invoiceId: string) {
  const { t } = useTranslation('finance')
  const [opened, setOpened] = useState<Opened | null>(null)
  const [error, setError] = useState<string | null>(null)
  const kept = useRef(false)

  useEffect(() => {
    if (!registerId) return
    let current = true
    setError(null)
    const pending = openRegisterPayment(siteId, registerId, {
      idempotencyKey: generateId(),
      invoiceIds: [invoiceId],
    })
    pending.then(
      (result) => {
        if (current) setOpened({ registerId, id: result.id, tseAvailable: result.tseAvailable })
      },
      (failure: unknown) => {
        if (current) setError(getErrorMessage(failure, t('register.failed')))
      },
    )
    return () => {
      current = false
      if (kept.current) return
      // A failed call is harmless: ACP's job cancels a forgotten draft.
      void pending.then((result) => cancelRegisterPayment(siteId, result.id)).catch(() => undefined)
    }
  }, [siteId, registerId, invoiceId, t])

  return {
    movement: opened?.registerId === registerId ? opened : null,
    error,
    keep: (value: boolean) => {
      kept.current = value
    },
  }
}

const IDLE_MS = 15 * 60_000

/** Calls `onIdle` after 15 minutes without input (spec, slice 3). */
export function useIdleTimeout(active: boolean, onIdle: () => void) {
  const callback = useRef(onIdle)
  useEffect(() => {
    callback.current = onIdle
  }, [onIdle])
  useEffect(() => {
    if (!active) return
    let timer = window.setTimeout(() => callback.current(), IDLE_MS)
    const restart = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => callback.current(), IDLE_MS)
    }
    const events = ['keydown', 'pointerdown', 'input'] as const
    for (const name of events) window.addEventListener(name, restart, true)
    return () => {
      window.clearTimeout(timer)
      for (const name of events) window.removeEventListener(name, restart, true)
    }
  }, [active])
}
