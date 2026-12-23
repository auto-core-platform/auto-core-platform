import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { downloadAccountingExportCsv } from '@/api/useAccountingExports'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'

/** Downloads an export file and checks its checksum; reports the result as a toast. */
export function useAccountingExportDownload() {
  const { t } = useTranslation('settings')
  const [isDownloading, setIsDownloading] = React.useState(false)

  const download = React.useCallback(
    async (exportId: string, expectedSha256?: string | null, filenameHint?: string) => {
      setIsDownloading(true)
      try {
        const { blob, filename } = await downloadAccountingExportCsv(exportId, expectedSha256 ?? undefined)
        triggerBlobDownload(blob, filenameHint ?? filename)
        toast.success(t('accountingExport.toast.downloaded'), {
          description: t('accountingExport.toast.downloadedDescription'),
        })
      } catch (error: unknown) {
        if (getErrorStatus(error) === 422) {
          toast.error(t('accountingExport.toast.checksumMismatch'), {
            description: getErrorMessage(error, t('accountingExport.toast.checksumMismatchDescription')),
          })
          return
        }
        toast.error(getErrorMessage(error, t('accountingExport.toast.downloadFailed')))
      } finally {
        setIsDownloading(false)
      }
    },
    [t],
  )

  return { isDownloading, download }
}
