import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirmOrderUpload, useDownloadOrderFile, type OrderFileGroup } from '@/api/order-files'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

/** Tab-separated part numbers and quantities, for a portal that takes no file. */
export function clipboardText(lines: OrderFileGroup['lines']): string {
  return lines.map((line) => `${line.partNumber}\t${line.quantity}`).join('\n')
}

export function useOrderFileRow(
  orderId: string,
  file: OrderFileGroup,
  beforeAction: () => Promise<boolean> | undefined,
) {
  const { t } = useTranslation('finance')
  const [isConfirmOpen, setConfirmOpen] = useState(false)
  const [isRepeatOpen, setRepeatOpen] = useState(false)
  const { mutateAsync: downloadFile } = useDownloadOrderFile(orderId)
  const confirmUpload = useConfirmOrderUpload(orderId)
  const { settingId, downloadCount, lines } = file

  const runDownload = useCallback(
    async (acknowledgeRepeat: boolean) => {
      if ((await beforeAction()) === false) return
      try {
        const result = await downloadFile({ settingId, acknowledgeRepeat })
        triggerBlobDownload(result.blob, result.fileName)
        setConfirmOpen(true)
      } catch (error) {
        toast.error(getErrorMessage(error))
      }
    },
    [beforeAction, downloadFile, settingId],
  )

  const download = useCallback(() => {
    if (downloadCount > 0) setRepeatOpen(true)
    else void runDownload(false)
  }, [downloadCount, runDownload])

  const copy = useCallback(() => {
    navigator.clipboard.writeText(clipboardText(lines)).then(
      () => toast.success(t('orderFiles.copied')),
      () => toast.error(t('orderFiles.copyFailed')),
    )
  }, [lines, t])

  const askConfirm = useCallback(() => setConfirmOpen(true), [])

  const confirm = async (portalOrderNumber: string) => {
    try {
      await confirmUpload.mutateAsync({ settingId, portalOrderNumber: portalOrderNumber.trim() })
      setConfirmOpen(false)
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return {
    download,
    downloadAgain: () => void runDownload(true),
    copy,
    askConfirm,
    confirm,
    isConfirming: confirmUpload.isPending,
    isConfirmOpen,
    setConfirmOpen,
    isRepeatOpen,
    setRepeatOpen,
  }
}
