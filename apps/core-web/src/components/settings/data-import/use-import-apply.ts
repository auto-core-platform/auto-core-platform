import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import {
  type ImportJob,
  useApplyImportJob,
  type ApplyImportJobPayload,
} from '@/api/imports'
import { laborKeys } from '@/api/labor'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

import type { ImportEntityTypeUi } from './import-field-labels'
import { canApplyImport } from './import-wizard-logic'

type LossConfirmation = { acceptAll: boolean; acceptedRowNumbers: number[] }

function buildLossOptions(losses: LossConfirmation | undefined) {
  if (!losses) return {}
  if (losses.acceptAll) return { accept_all_price_losses: true }
  return losses.acceptedRowNumbers.length > 0
    ? { accepted_loss_row_numbers: losses.acceptedRowNumbers }
    : {}
}

function buildApplyPayload(params: {
  entityType: ImportEntityTypeUi
  jobId: string
  acceptAllPriceJumps: boolean
  acceptedRowNumbers: number[]
  acceptOlderSnapshot: boolean
  priceLosses?: LossConfirmation
  sameCustomerRowNumbers: number[]
}): ApplyImportJobPayload {
  const olderOptions = params.acceptOlderSnapshot ? { accept_older_snapshot: true } : {}
  const lossOptions = buildLossOptions(params.priceLosses)
  const offersSameChoice = params.entityType === 'CUSTOMER' || params.entityType === 'VENDOR'
  if (offersSameChoice && params.sameCustomerRowNumbers.length > 0) {
    return {
      jobId: params.jobId,
      options: { same_customer_row_numbers: params.sameCustomerRowNumbers },
    }
  }
  if (params.entityType !== 'SUPPLIER_PRICE_LIST') {
    const options = { ...olderOptions, ...lossOptions }
    return Object.keys(options).length > 0 ? { jobId: params.jobId, options } : params.jobId
  }
  return {
    jobId: params.jobId,
    options: {
      accept_all_price_jumps: params.acceptAllPriceJumps,
      accepted_row_numbers: params.acceptAllPriceJumps
        ? undefined
        : params.acceptedRowNumbers.length > 0
          ? params.acceptedRowNumbers
          : undefined,
      ...olderOptions,
      ...lossOptions,
    },
  }
}

function canStartApply(params: {
  dryRunJob: ImportJob | null
  applyEnabled: boolean
  inFlight: boolean
}): boolean {
  return Boolean(params.dryRunJob) && params.applyEnabled && !params.inFlight
}

function applyIsEnabled(params: {
  dryRunJob: ImportJob | null
  dryRunStale: boolean
  errorThreshold: number
  isPending: boolean
  applyInFlight: boolean
  sourceIsCurrent: boolean
}): boolean {
  return (
    params.sourceIsCurrent &&
    canApplyImport({
      dryRunJob: params.dryRunJob,
      dryRunStale: params.dryRunStale,
      errorThreshold: params.errorThreshold,
      isApplying: params.isPending || params.applyInFlight,
    })
  )
}

function invalidateLaborCaches(
  queryClient: QueryClient,
  entityType: ImportEntityTypeUi,
): void {
  if (entityType !== 'LABOR_OPERATION') return
  void queryClient.invalidateQueries({ queryKey: laborKeys.operations() })
  void queryClient.invalidateQueries({ queryKey: laborKeys.categories() })
}

/** The "same customer" choices of one dry run; a new job starts without any. */
function useSameCustomerRows(jobId: string | undefined) {
  const [chosen, setChosen] = React.useState<{ jobId?: string; rows: number[] }>({ rows: [] })
  const sameCustomerRowNumbers = chosen.jobId === jobId ? chosen.rows : []
  const setSameCustomerRow = (rowNo: number, sameCustomer: boolean) => {
    const others = sameCustomerRowNumbers.filter((other) => other !== rowNo)
    setChosen({ jobId, rows: sameCustomer ? [...others, rowNo] : others })
  }
  return { sameCustomerRowNumbers, setSameCustomerRow }
}

/** Applies a dry-run job and keeps the confirm dialog and the labor caches in sync. */
export function useImportApply(params: {
  entityType: ImportEntityTypeUi
  dryRunJob: ImportJob | null
  dryRunStale: boolean
  errorThreshold: number
  sourceIsCurrent: boolean
  acceptAllPriceJumps: boolean
  acceptedRowNumbers: number[]
  priceLosses?: LossConfirmation
  onApplied: (job: ImportJob) => void
}): {
  applyEnabled: boolean
  isPending: boolean
  applyInFlight: boolean
  confirmApplyOpen: boolean
  setConfirmApplyOpen: (open: boolean) => void
  handleApply: () => Promise<void>
  /** The server asked to confirm that an older open items file replaces the current one. */
  olderSnapshotRequired: boolean
  olderSnapshotAccepted: boolean
  setOlderSnapshotAccepted: (accepted: boolean) => void
  /** Dry-run rows chosen as "same customer" as the holder of their e-mail. */
  sameCustomerRowNumbers: number[]
  setSameCustomerRow: (rowNo: number, sameCustomer: boolean) => void
} {
  const { t } = useTranslation(['settings', 'common'])
  const queryClient = useQueryClient()
  const mutation = useApplyImportJob()
  const [applyInFlight, setApplyInFlight] = React.useState(false)
  const [confirmApplyOpen, setConfirmApplyOpen] = React.useState(false)
  const [olderSnapshotRequired, setOlderSnapshotRequired] = React.useState(false)
  const [olderSnapshotAccepted, setOlderSnapshotAccepted] = React.useState(false)
  const applyInFlightRef = React.useRef(false)
  const jobId = params.dryRunJob?.id
  const sameCustomer = useSameCustomerRows(jobId)

  // The confirmation belongs to one job: a later job asks again.
  React.useEffect(() => {
    setOlderSnapshotRequired(false)
    setOlderSnapshotAccepted(false)
  }, [jobId])

  const applyEnabled = applyIsEnabled({
    dryRunJob: params.dryRunJob,
    dryRunStale: params.dryRunStale,
    errorThreshold: params.errorThreshold,
    isPending: mutation.isPending,
    applyInFlight,
    sourceIsCurrent: params.sourceIsCurrent,
  })

  const handleApply = async () => {
    const job = params.dryRunJob
    const startable = canStartApply({
      dryRunJob: job,
      applyEnabled,
      inFlight: applyInFlightRef.current,
    })
    if (!startable || !job) return
    applyInFlightRef.current = true
    setApplyInFlight(true)
    try {
      const result = await mutation.mutateAsync(
        buildApplyPayload({
          entityType: params.entityType,
          jobId: job.id,
          acceptAllPriceJumps: params.acceptAllPriceJumps,
          acceptedRowNumbers: params.acceptedRowNumbers,
          acceptOlderSnapshot: olderSnapshotRequired && olderSnapshotAccepted,
          priceLosses: params.priceLosses,
          sameCustomerRowNumbers: sameCustomer.sameCustomerRowNumbers,
        }),
      )
      setOlderSnapshotRequired(false)
      setOlderSnapshotAccepted(false)
      if (result.status === 'APPLIED') {
        params.onApplied(result)
        setConfirmApplyOpen(false)
        invalidateLaborCaches(queryClient, params.entityType)
        toast.success(t('dataImport.toast.applied'))
        return
      }
      if (result.status === 'APPLYING') {
        params.onApplied(result)
        setConfirmApplyOpen(false)
        return
      }
      params.onApplied(result)
      setConfirmApplyOpen(false)
    } catch (error) {
      if (getErrorCode(error) === 'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION') {
        setOlderSnapshotRequired(true)
        return
      }
      toast.error(getErrorMessage(error, t('dataImport.toast.applyFailed')))
    } finally {
      applyInFlightRef.current = false
      setApplyInFlight(false)
    }
  }

  return {
    applyEnabled,
    isPending: mutation.isPending,
    applyInFlight,
    confirmApplyOpen,
    setConfirmApplyOpen,
    handleApply,
    olderSnapshotRequired,
    olderSnapshotAccepted,
    setOlderSnapshotAccepted,
    ...sameCustomer,
  }
}
