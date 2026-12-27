import { useCallback, useMemo, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useAuth } from '@/auth/AuthProvider'
import type { StorageLocation } from '@/api/locations'
import { useMySites } from '@/api/sites'
import {
  useAcceptReturnStockTransfer,
  useApproveStockTransfer,
  useCancelStockTransfer,
  useReceiveStockTransfer,
  useRejectStockTransfer,
  useReturnStockTransfer,
  useShipStockTransfer,
} from '@/api/stock-transfers'
import type { AcceptReturnStockTransferPayload, ReturnStockTransferPayload, StockTransfer } from '@/api/stock-transfers'
import { generateId } from '@/lib/id'
import { normalizeApiError } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'
import {
  buildApproveLines,
  buildReceiveLines,
  buildReturnLines,
  findReceiveIssues,
  getTransferAccess,
  hasInvalidBookingQty,
  hasInvalidSplitQty,
} from './stock-transfer-detail-logic'
import type { ReceiveLineIssues, TransferAccess } from './stock-transfer-detail-logic'
import { buildMemberSiteIdSet, getLinesMissingShipSourceBins } from './stock-transfer-permissions'
import { formatLocationLabel } from '@/lib/location-label'
import type { SplitRow } from './ship-source-options'
import { buildShipPayload, hasInvalidShipQty, toShipTransfer, type ShipRemainder } from './ship-quantities'

type QtyByLine = Record<string, string>

/** The position a failed action names (`lineId` from the server) and the text to show at it. */
export type TransferLineError = { lineId: string; text: string }

function toLineError(error: unknown, text: string): TransferLineError | null {
  const lineId = normalizeApiError(error)?.params.lineId
  return lineId ? { lineId, text } : null
}

export async function runAction(
  successMessage: string,
  failureMessage: string,
  action: () => Promise<unknown>,
  setLineError: (error: TransferLineError | null) => void,
) {
  setLineError(null)
  try {
    await action()
    toast.success(successMessage)
  } catch (actionError: unknown) {
    const text = getErrorMessage(actionError, failureMessage)
    const lineError = toLineError(actionError, text)
    // A named position carries the detail inline; the toast stays short so it does not cover it.
    toast.error(lineError ? failureMessage : text)
    setLineError(lineError)
  }
}

/** Who is viewing and what they may do with the transfer. */
export function useTransferAccess(id: string, transfer: StockTransfer | undefined) {
  const { user } = useAuth()
  const sessionQuery = useAuthSession(user?.uid ?? user?.email ?? null, Boolean(user))
  const { data: mySites = [] } = useMySites(Boolean(id))
  const memberSiteIds = useMemo(
    () => buildMemberSiteIdSet(mySites.map((site) => site.id)),
    [mySites],
  )

  const session = sessionQuery.data
  const viewerAccess = useAccess()
  const access = getTransferAccess(transfer, memberSiteIds, {
    activeSiteId: session?.activeSiteId ?? null,
    access: viewerAccess,
  })

  return { access, memberSiteIds }
}

/** Display labels for storage locations (part labels come with each line). */
export function useTransferLabels(locations: StorageLocation[]) {
  useTranslation(['inventory'])
  const locationLabelById = new Map<string, string>()
  for (const location of locations) {
    locationLabelById.set(location.id, formatLocationLabel(location.code, location.name))
  }

  return { locationLabelById }
}

function withoutIssue(issues: ReceiveLineIssues, lineId: string): ReceiveLineIssues {
  return Object.fromEntries(Object.entries(issues).filter(([id]) => id !== lineId))
}

function lineSetter(update: Dispatch<SetStateAction<QtyByLine>>) {
  return (lineId: string, value: string) =>
    update((current) => ({ ...current, [lineId]: value }))
}

/** Per-line values the user typed or picked in the lines table. */
export function useTransferLineInputs() {
  const [approveQtyByLine, setApproveQtyByLine] = useState<QtyByLine>({})
  const [receiveQtyByLine, setReceiveQtyByLine] = useState<QtyByLine>({})
  const [returnQtyByLine, setReturnQtyByLine] = useState<QtyByLine>({})
  const [destLocationByLine, setDestLocationByLine] = useState<QtyByLine>({})
  const [sourceLocationByLine, setSourceLocationByLine] = useState<QtyByLine>({})
  const [splitByLine, setSplitByLine] = useState<Record<string, SplitRow[]>>({})
  const [receiveIssues, setReceiveIssues] = useState<ReceiveLineIssues>({})
  const [lineError, setLineError] = useState<TransferLineError | null>(null)
  const [shipQtyByLine, setShipQtyByLine] = useState<QtyByLine>({})
  const [remainderByLine, setRemainderByLine] = useState<Record<string, ShipRemainder>>({})

  return {
    approveQtyByLine,
    lineError,
    setLineError,
    receiveQtyByLine,
    returnQtyByLine,
    destLocationByLine,
    sourceLocationByLine,
    splitByLine,
    shipQtyByLine,
    remainderByLine,
    // A split adds up to the old quantity, so a new ship quantity proposes the bins again.
    setShipQty: useCallback((lineId: string, value: string) => {
      setShipQtyByLine((current) => ({ ...current, [lineId]: value }))
      setSplitByLine((current) =>
        Object.fromEntries(Object.entries(current).filter(([id]) => id !== lineId)),
      )
    }, []),
    setRemainder: (lineId: string, value: ShipRemainder) =>
      setRemainderByLine((current) => ({ ...current, [lineId]: value })),
    // An empty list records that the user went back to one bin, so no split is proposed again.
    setSplit: useCallback(
      (lineId: string, rows: SplitRow[]) =>
        setSplitByLine((current) => ({ ...current, [lineId]: rows })),
      [],
    ),
    setApproveQty: lineSetter(setApproveQtyByLine),
    receiveIssues,
    setReceiveIssues,
    setReceiveQty: (lineId: string, value: string) => {
      setReceiveQtyByLine((current) => ({ ...current, [lineId]: value }))
      setReceiveIssues((current) => withoutIssue(current, lineId))
    },
    setReturnQty: lineSetter(setReturnQtyByLine),
    setDestLocation: (lineId: string, value: string) => {
      setDestLocationByLine((current) => ({ ...current, [lineId]: value }))
      setReceiveIssues((current) => withoutIssue(current, lineId))
    },
    setSourceLocation: lineSetter(setSourceLocationByLine),
    clearReceiveQty: () => setReceiveQtyByLine({}),
  }
}

export type TransferLineInputs = ReturnType<typeof useTransferLineInputs>

/** Approve, reject and cancel, with the optional reasons typed in the dialogs. */
export function useRequestActions(id: string, inputs: TransferLineInputs) {
  const { t } = useTranslation(['inventory', 'common'])
  const approveMutation = useApproveStockTransfer(id)
  const rejectMutation = useRejectStockTransfer(id)
  const cancelMutation = useCancelStockTransfer(id)
  const [rejectReason, setRejectReason] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const failed = t('inventory:stockTransfers.detail.toast.actionFailed')

  return {
    rejectReason,
    setRejectReason,
    cancelReason,
    setCancelReason,
    approvePending: approveMutation.isPending,
    approve: (transfer: StockTransfer, qtyOverride?: Record<string, string>) => {
      if (approveMutation.isPending) return
      const lines = buildApproveLines(
        transfer,
        { ...inputs.approveQtyByLine, ...qtyOverride },
        inputs.sourceLocationByLine,
      )
      if (!lines) {
        toast.error(t('inventory:stockTransfers.detail.toast.approveQtyInvalid'))
        return
      }
      return runAction(
        t('inventory:stockTransfers.detail.toast.approved'),
        failed,
        () => approveMutation.mutateAsync({ expectedVersion: transfer.version, lines }),
        inputs.setLineError,
      )
    },
    reject: (transfer: StockTransfer) => {
      const reason = rejectReason.trim()
      if (!reason) return
      return runAction(t('inventory:stockTransfers.detail.toast.rejected'), failed, () =>
        rejectMutation.mutateAsync({
          expectedVersion: transfer.version,
          reason,
        }),
        inputs.setLineError,
      )
    },
    cancel: (transfer: StockTransfer) =>
      runAction(t('inventory:stockTransfers.detail.toast.cancelled'), failed, () =>
        cancelMutation.mutateAsync({
          expectedVersion: transfer.version,
          reason: cancelReason || undefined,
        }),
        inputs.setLineError,
      ),
  }
}

/** Ship, receive and return, validated against what the user entered per line. */
export function useFulfilmentActions(
  id: string,
  access: TransferAccess,
  inputs: TransferLineInputs,
) {
  const { t } = useTranslation(['inventory'])
  const shipMutation = useShipStockTransfer(id)
  const receiveMutation = useReceiveStockTransfer(id)
  const returnMutation = useReturnStockTransfer(id)
  const acceptReturnMutation = useAcceptReturnStockTransfer(id)
  const failed = t('inventory:stockTransfers.detail.toast.actionFailed')

  return {
    shipPending: shipMutation.isPending,
    receivePending: receiveMutation.isPending,
    returnPending: returnMutation.isPending,
    acceptReturnPending: acceptReturnMutation.isPending,
    acceptReturn: (transfer: StockTransfer, lines: AcceptReturnStockTransferPayload['lines']) => {
      if (acceptReturnMutation.isPending) return
      return runAction(t('inventory:stockTransfers.detail.toast.returnAccepted'), failed, () =>
        acceptReturnMutation.mutateAsync({
          expectedVersion: transfer.version,
          idempotencyKey: generateId(),
          lines,
        }),
        inputs.setLineError,
      )
    },
    ship: (transfer: StockTransfer) => {
      if (shipMutation.isPending) return
      if (!access.canShip) {
        toast.error(t('inventory:stockTransfers.detail.toast.switchSiteBeforeShip'))
        return
      }
      const { sourceLocationByLine, splitByLine, shipQtyByLine } = inputs
      if (hasInvalidSplitQty(transfer, splitByLine) || hasInvalidShipQty(transfer, shipQtyByLine)) {
        toast.error(t('inventory:stockTransfers.detail.toast.qtyInvalid'))
        return
      }
      const shipping = toShipTransfer(transfer, shipQtyByLine)
      if (getLinesMissingShipSourceBins(shipping, sourceLocationByLine, splitByLine).length > 0) {
        toast.error(t('inventory:stockTransfers.detail.toast.selectSourceBins'))
        return
      }
      return runAction(t('inventory:stockTransfers.detail.toast.shipped'), failed, () =>
        shipMutation.mutateAsync({
          expectedVersion: transfer.version,
          lines: buildShipPayload(transfer, inputs),
        }),
        inputs.setLineError,
      )
    },
    receive: (transfer: StockTransfer) => {
      if (receiveMutation.isPending) return
      if (!access.canReceive) {
        toast.error(t('inventory:stockTransfers.detail.toast.switchSiteBeforeReceive'))
        return
      }
      if (hasInvalidBookingQty(transfer, inputs.receiveQtyByLine)) {
        toast.error(t('inventory:stockTransfers.detail.toast.qtyInvalid'))
        return
      }
      const lines = buildReceiveLines(transfer, inputs.receiveQtyByLine, inputs.destLocationByLine)
      const issues = findReceiveIssues(transfer, inputs.receiveQtyByLine, inputs.destLocationByLine)
      inputs.setReceiveIssues(issues)
      if (lines.length === 0 || Object.values(issues).some((issue) => issue.dest)) {
        toast.error(t('inventory:stockTransfers.detail.toast.enterReceiveQty'))
        return
      }
      return runAction(t('inventory:stockTransfers.detail.toast.received'), failed, async () => {
        const received = await receiveMutation.mutateAsync({
          expectedVersion: transfer.version,
          idempotencyKey: generateId(),
          lines,
        })
        inputs.clearReceiveQty()
        const job = received.jobReservation
        if (job?.skipped) {
          toast.warning(
            t(`inventory:stockTransfers.detail.toast.notReserved.${job.skipped}`, { order: job.workshopOrderNumber }),
          )
        }
      }, inputs.setLineError)
    },
    returnLines: (transfer: StockTransfer) => buildReturnLines(transfer, inputs.returnQtyByLine),
    /** Validates the typed quantities; true when the confirmation dialog may open. */
    hasReturnLines: (transfer: StockTransfer) => {
      if (hasInvalidBookingQty(transfer, inputs.returnQtyByLine)) {
        toast.error(t('inventory:stockTransfers.detail.toast.qtyInvalid'))
        return false
      }
      if (buildReturnLines(transfer, inputs.returnQtyByLine).length > 0) return true
      toast.error(t('inventory:stockTransfers.detail.toast.enterReturnQty'))
      return false
    },
    returnUnreceived: (
      transfer: StockTransfer,
      reason: ReturnStockTransferPayload['reason'],
      wrongItemNotes: Record<string, string> = {},
    ) => {
      if (returnMutation.isPending) return
      const lines = buildReturnLines(transfer, inputs.returnQtyByLine, wrongItemNotes)
      const successMessage =
        reason === 'NOT_ARRIVED'
          ? t('inventory:stockTransfers.detail.toast.reportedMissing')
          : t('inventory:stockTransfers.detail.toast.returned')
      return runAction(successMessage, failed, () =>
        returnMutation.mutateAsync({
          expectedVersion: transfer.version,
          idempotencyKey: generateId(),
          reason,
          lines,
        }),
        inputs.setLineError,
      )
    },
  }
}
