import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  type AccountingExportPreviewResponseDto,
  useGenerateAccountingExport,
  usePreviewAccountingExport,
} from '@/api/useAccountingExports'
import { generatedToastDescription } from '@/components/settings/accounting-export-left-out'
import { truncateHash } from '@/components/settings/accounting-export-preview-card'
import { useAccountingExportDownload } from '@/components/settings/use-accounting-export-download'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import type { AccountingExportScope } from './accounting-export-links'

/** One export run for a fixed scope: the preview loads at once, then create and download. */
export function useAccountingExportRun(scope: AccountingExportScope) {
  const { t } = useTranslation(['settings', 'common'])
  const { mutateAsync: requestPreview } = usePreviewAccountingExport()
  const generateMutation = useGenerateAccountingExport()
  const { isDownloading, download } = useAccountingExportDownload()
  const [preview, setPreview] = useState<AccountingExportPreviewResponseDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [acknowledgeOverlap, setAcknowledgeOverlap] = useState(false)
  const [created, setCreated] = useState<{ id: string; sha256: string } | null>(null)
  const started = useRef(false)

  const loadPreview = useCallback(async () => {
    setError(null)
    try {
      const { legalEntityId, dateFrom, dateTo } = scope
      setPreview(await requestPreview({ legalEntityId, dateFrom, dateTo }))
      setAcknowledgeOverlap(false)
    } catch (cause: unknown) {
      setError(
        getErrorStatus(cause) === 403
          ? t('accountingExport.forbidden')
          : getErrorMessage(cause, t('accountingExport.toast.previewFailed')),
      )
    }
  }, [requestPreview, scope, t])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void loadPreview()
  }, [loadPreview])

  const needsOverlapAck = Boolean(preview && preview.overlaps.length > 0 && !acknowledgeOverlap)

  const generate = async () => {
    if (!preview) return
    try {
      const run = await generateMutation.mutateAsync({
        legalEntityId: scope.legalEntityId,
        dateFrom: scope.dateFrom,
        dateTo: scope.dateTo,
        previewHash: preview.previewHash,
        profileVersion: preview.profileVersion,
        idempotencyKey: crypto.randomUUID(),
        acknowledgeOverlap,
      })
      setCreated({ id: run.id, sha256: run.sha256 })
      toast.success(t('accountingExport.toast.generated'), {
        description: generatedToastDescription(t, run, truncateHash(run.sha256)),
      })
    } catch (cause: unknown) {
      toast.error(getErrorMessage(cause, t('accountingExport.toast.generateFailed')))
      // The data may have changed since the preview: show the current one before the next try.
      await loadPreview()
    }
  }

  return {
    preview,
    error,
    loadPreview: () => void loadPreview(),
    acknowledgeOverlap,
    setAcknowledgeOverlap,
    needsOverlapAck,
    generate: () => void generate(),
    isGenerating: generateMutation.isPending,
    created,
    download: () => created && void download(created.id, created.sha256),
    isDownloading,
  }
}
