import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { fetchCustomerDataPackage, type CustomerDataPackage } from '@/api/customer-gdpr'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

const FILE_PREFIX: Record<CustomerDataPackage, 'gdpr.files.access' | 'gdpr.files.export'> = {
  'art15-export': 'gdpr.files.access',
  'art20-export': 'gdpr.files.export',
}

/** Downloads the Art. 15 or Art. 20 package as a JSON file; `pending` names the running one. */
export function useCustomerDataDownload(customerId: string) {
  const { t } = useTranslation('customers')
  const [pending, setPending] = useState<CustomerDataPackage | null>(null)

  const download = useCallback(
    async (kind: CustomerDataPackage) => {
      setPending(kind)
      try {
        const blob = await fetchCustomerDataPackage(customerId, kind)
        const day = new Date().toISOString().slice(0, 10)
        triggerBlobDownload(blob, `${t(FILE_PREFIX[kind])}-${customerId}-${day}.json`)
        toast.success(t('gdpr.downloaded'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('gdpr.downloadFailed')))
      } finally {
        setPending(null)
      }
    },
    [customerId, t],
  )

  return { download, pending }
}
