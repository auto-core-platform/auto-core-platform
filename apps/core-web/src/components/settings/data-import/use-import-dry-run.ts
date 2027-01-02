import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { ImportEntityType, ImportJob } from '@/api/imports'
import { useImportDryRun } from '@/api/imports'
import { getErrorMessage } from '@/lib/error-utils'

import type { ImportEntityTypeUi } from './import-field-labels'
import { uploadImportFileDirectly } from './import-direct-upload-client'
import { usesDirectImportUpload } from './import-upload-limit'
import type { ImportWizardOptions } from './import-wizard-logic'
import { useImportNumberFormat } from './use-import-number-format'

function effectiveOptions(params: {
  entityType: ImportEntityTypeUi
  options: ImportWizardOptions
  configuredThreshold: number
  reading: ImportWizardOptions['ambiguous_number_reading'] | null | undefined
}): ImportWizardOptions {
  // The date stays chosen while the data type changes, but only opening stock takes it.
  const chosen =
    params.entityType === 'STOCK_OPENING_BALANCE'
      ? params.options
      : { ...params.options, cutover_date: undefined }
  const options = params.reading
    ? { ...chosen, ambiguous_number_reading: params.reading }
    : chosen
  if (params.entityType !== 'SUPPLIER_PRICE_LIST') {
    return options
  }
  return { ...options, price_jump_threshold_percent: params.configuredThreshold }
}

/** Starts the dry-run of the uploaded file and hands the resulting job to the caller. */
export function useImportDryRunAction(params: {
  entityType: ImportEntityTypeUi
  sourceSystem: string
  configuredSources: string[]
  mapping: Record<string, string>
  options: ImportWizardOptions
  file: File | null
  configuredThreshold: number
  missingRequired: string[]
  onDryRunJob: (job: ImportJob) => void
}): {
  runDryRun: () => Promise<void>
  isPending: boolean
  uploadProgressPercent: number | null
  numberFormat: ReturnType<typeof useImportNumberFormat>
} {
  const { t } = useTranslation(['settings', 'common'])
  const mutation = useImportDryRun()
  const [isDirectPending, setIsDirectPending] = React.useState(false)
  const [uploadProgressPercent, setUploadProgressPercent] = React.useState<number | null>(null)
  const numberFormat = useImportNumberFormat(params.file, params.mapping)
  const requestCounter = React.useRef(0)
  const selection = React.useRef({
    sourceSystem: params.sourceSystem,
    configuredSources: params.configuredSources,
  })
  React.useLayoutEffect(() => {
    selection.current = {
      sourceSystem: params.sourceSystem,
      configuredSources: params.configuredSources,
    }
  })

  // The source can change or be deleted while the upload is in flight; a late
  // result must not restore a job the operator can no longer apply.
  const isSuperseded = (requestId: number, requestedSource: string) =>
    requestId !== requestCounter.current ||
    selection.current.sourceSystem.trim() !== requestedSource ||
    !selection.current.configuredSources.includes(requestedSource)

  const runDryRun = async () => {
    if (!params.file) {
      toast.error(t('dataImport.toast.selectCsv'))
      return
    }
    if (params.missingRequired.length > 0) {
      toast.error(t('dataImport.toast.mapRequired'))
      return
    }

    const file = params.file
    const options = effectiveOptions({
      entityType: params.entityType,
      options: params.options,
      configuredThreshold: params.configuredThreshold,
      reading: numberFormat.question?.reading,
    })
    const direct = usesDirectImportUpload(file)
    const requestedSource = params.sourceSystem.trim()
    const requestId = ++requestCounter.current

    try {
      if (direct) {
        setIsDirectPending(true)
        setUploadProgressPercent(0)
      }
      const job = direct
        ? await uploadImportFileDirectly({
            file,
            entityType: params.entityType as ImportEntityType,
            sourceSystem: requestedSource,
            mapping: params.mapping,
            options,
            onProgress: (uploadedBytes, totalBytes) =>
              setUploadProgressPercent(
                totalBytes > 0 ? Math.round((uploadedBytes / totalBytes) * 100) : 100,
              ),
          })
        : await mutation.mutateAsync({
            file,
            entityType: params.entityType as ImportEntityType,
            sourceSystem: requestedSource,
            mapping: params.mapping,
            options,
          })
      if (isSuperseded(requestId, requestedSource)) return
      params.onDryRunJob(job)
    } catch (error) {
      if (numberFormat.askFrom(error)) return
      toast.error(getErrorMessage(error, t('dataImport.toast.dryRunFailed')))
    } finally {
      setIsDirectPending(false)
      setUploadProgressPercent(null)
    }
  }

  return {
    runDryRun,
    isPending: mutation.isPending || isDirectPending,
    uploadProgressPercent,
    numberFormat,
  }
}
