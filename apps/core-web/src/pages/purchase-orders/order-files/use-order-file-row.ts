import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useConfirmOrderUpload,
  useDownloadOrderFile,
  useFreshOrderFiles,
  type OrderFileGroup,
} from '@/api/order-files'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'

/** Tab-separated part numbers and quantities, for a portal that takes no file. */
export function clipboardText(lines: OrderFileGroup['lines']): string {
  return lines.map((line) => `${line.partNumber}\t${line.quantity}`).join('\n')
}

/**
 * Writes text that is still being loaded. Safari allows the clipboard only during the click, so the pending text
 * is handed over at once where `ClipboardItem` exists.
 */
function writeClipboard(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem === 'undefined') {
    return text.then((value) => navigator.clipboard.writeText(value))
  }
  const blob = text.then((value) => new Blob([value], { type: 'text/plain' }))
  return navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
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
  const freshFiles = useFreshOrderFiles(orderId)
  const { settingId, downloadCount } = file

  const runDownload = useCallback(
    async (acknowledgeRepeat: boolean) => {
      if ((await beforeAction()) === false) return
      try {
        const result = await downloadFile({ settingId, acknowledgeRepeat })
        triggerBlobDownload(result.blob, result.fileName)
        if (result.signalFile) triggerBlobDownload(new Blob([]), result.signalFile)
        setConfirmOpen(true)
      } catch (error) {
        toast.error(getErrorMessage(error))
      }
    },
    [beforeAction, downloadFile, settingId],
  )

  const download = useCallback(() => {
    if (downloadCount > 0 || file.alreadyOrdered) setRepeatOpen(true)
    else void runDownload(false)
  }, [downloadCount, file.alreadyOrdered, runDownload])

  /** Saves a pending quantity first and copies the lines as the server has them then. */
  const copy = useCallback(() => {
    const text = (async () => {
      if ((await beforeAction()) === false) throw new Error('not saved')
      const group = (await freshFiles()).files.find((entry) => entry.settingId === settingId)
      if (!group) throw new Error('no lines')
      return clipboardText(group.lines)
    })()
    writeClipboard(text).then(
      () => toast.success(t('orderFiles.copied')),
      () => toast.error(t('orderFiles.copyFailed')),
    )
  }, [beforeAction, freshFiles, settingId, t])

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
