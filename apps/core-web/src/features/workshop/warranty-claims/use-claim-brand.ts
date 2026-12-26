import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { WarrantyClaim } from '@/api/types'
import { downloadWarrantyTransferFile, useWarrantyClaimFields } from '@/api/warranty-brands'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

/**
 * AUT-4583: the brand setting of the open claim and its two transfer actions. `brand` is undefined when
 * the brand has no setting; the claim then works as before.
 */
export function useClaimBrand(
  orderId: string,
  claim: WarrantyClaim,
  flush: () => Promise<boolean>,
  markSubmitted: (externalReference?: string) => Promise<boolean>,
) {
  const { t } = useTranslation('workshop')
  const query = useWarrantyClaimFields(orderId, claim.id, claim.updatedAt)
  const brand = query.data?.fields?.length ? query.data : undefined
  const [submitOpen, setSubmitOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const download = async () => {
    if (!(await flush())) return
    try {
      const file = await downloadWarrantyTransferFile(orderId, claim.id)
      triggerBlobDownload(file, `claim-${claim.id.slice(0, 8)}.csv`)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('warranty.brand.fileFailed')))
    }
  }

  const orExplain = (run: () => void) => () => {
    if (brand) run()
    else toast.error(t('warranty.brand.noSetting'))
  }

  // A brand with a setting is confirmed with the number its portal gave.
  const submit = () => {
    if (brand) setSubmitOpen(true)
    else void markSubmitted()
  }

  const submitInPortal = async (externalReference: string) => {
    if (await markSubmitted(externalReference)) setSubmitOpen(false)
  }

  return {
    brand,
    submit,
    submitInPortal,
    submitOpen,
    setSubmitOpen,
    importOpen,
    setImportOpen,
    handlers: {
      transferFile: orExplain(() => void download()),
      importAnswer: orExplain(() => setImportOpen(true)),
    },
  }
}
