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

  const openDialog = () => {
    setDialogKey((key) => key + 1)
    setOpen(true)
  }

  const create = async (values: CreateWarrantyClaimValues) => {
    try {
      const created = await createClaim.mutateAsync({ orderId, payload: values })
      if (isMounted.current) {
        setOpen(false)
        onCreated(created.id)
      }
      toast.success(t('warrantyClaimsPage.created'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('warrantyClaimsPage.createFailed')))
    }
  }

  return { open, setOpen, dialogKey, openDialog, create, isPending: createClaim.isPending }
}
