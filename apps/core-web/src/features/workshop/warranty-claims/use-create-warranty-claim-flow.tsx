import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useCreateWarrantyClaim } from '@/api/warranty-claims'
import { getErrorMessage } from '@/lib/error-utils'
import type { CreateWarrantyClaimValues } from './CreateWarrantyClaimDialog'

/**
 * Dialog state and the create call of the claims page. The draft exists only after `create` ran;
 * `onCreated` is skipped when the advisor left the page while the request was in flight.
 */
export function useCreateWarrantyClaimFlow(orderId: string, onCreated: (claimId: string) => void) {
  const { t } = useTranslation('workshop')
  const createClaim = useCreateWarrantyClaim()
  const [open, setOpen] = useState(false)
  const [dialogKey, setDialogKey] = useState(0)

  const isMounted = useRef(true)
  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  // Both are refs: a second click arrives before React has rendered the pending state.
  const isLocked = useRef(false)
  const attempt = useRef<{ request: string; key: string } | null>(null)

  const openDialog = () => {
    isLocked.current = false
    attempt.current = null
    setDialogKey((key) => key + 1)
    setOpen(true)
  }

  /** A retry of the same entry keeps its key, so the API answers with the claim it may already have made. */
  const keyFor = (values: CreateWarrantyClaimValues) => {
    const request = JSON.stringify([orderId, values])
    if (attempt.current?.request !== request) attempt.current = { request, key: crypto.randomUUID() }
    return attempt.current.key
  }

  const create = async (values: CreateWarrantyClaimValues) => {
    if (isLocked.current) return
    // Stays locked after success until the dialog is opened again: it is still clickable while it fades out.
    isLocked.current = true
    try {
      const created = await createClaim.mutateAsync({ orderId, payload: values, idempotencyKey: keyFor(values) })
      if (isMounted.current) {
        setOpen(false)
        onCreated(created.id)
      }
      toast.success(t('warrantyClaimsPage.created'))
    } catch (error: unknown) {
      isLocked.current = false
      toast.error(getErrorMessage(error, t('warrantyClaimsPage.createFailed')))
    }
  }

  return { open, setOpen, dialogKey, openDialog, create, isPending: createClaim.isPending }
}
