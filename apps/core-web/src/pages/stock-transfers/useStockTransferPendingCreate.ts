import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getErrorMessage, normalizeApiError } from '@/api/api-error'
import { useCreateStockTransfer, type CreateStockTransferPayload, type StockTransfer } from '@/api/stock-transfers'
import type { StockTransferCreateDraft } from './useStockTransferCreateForm'
import { describePendingCreateError, useListPendingCreate, useReopenedCreate } from '@/features/interaction/use-list-pending-create'

export type StockTransferCreateRequest = CreateStockTransferPayload & {
  fromSiteName: string
  toSiteName: string
  /** The dialog entries as typed, for "Bearbeiten". */
  draft: StockTransferCreateDraft
}

/** Site names the user picked. No transfer number, quantity or status. */
function buildPendingTransfer(localId: string, payload: StockTransferCreateRequest): StockTransfer {
  return {
    id: localId,
    transferNumber: '',
    fromSiteId: payload.fromSiteId,
    fromSiteName: payload.fromSiteName,
    toSiteId: payload.toSiteId,
    toSiteName: payload.toSiteName,
    status: 'REQUESTED',
    version: 0,
    requestedByUserId: '',
    requestedByMe: false,
    approvedByUserId: null,
    shippedByUserId: null,
    receivedByUserId: null,
    rejectReason: null,
    cancelReason: null,
    returnReason: null,
    note: payload.note ?? null,
    neededBy: payload.neededBy ?? null,
    workshopOrderId: payload.workshopOrderId ?? null,
    workshopOrderNumber: null,
    createdAt: '',
    updatedAt: '',
    lines: [],
  }
}

/** The one way both entries (list and article page) send a request, confirm it and word its failure. */
export function useStockTransferSubmit() {
  const { t } = useTranslation('inventory')
  const navigate = useNavigate()
  const createTransfer = useCreateStockTransfer()
  return {
    create: (request: StockTransferCreateRequest) =>
      createTransfer.mutateAsync({
        fromSiteId: request.fromSiteId,
        toSiteId: request.toSiteId,
        lines: request.lines,
        note: request.note,
        neededBy: request.neededBy,
        workshopOrderId: request.workshopOrderId,
      }),
    describeError: (error: unknown) => {
      const failed = t('stockTransfers.create.failed')
      // A domain code names what to correct, e.g. a needed-by date in the past.
      if (normalizeApiError(error)?.code) return getErrorMessage(error, failed)
      return describePendingCreateError(error, { unconfirmed: t('stockTransfers.create.createUnconfirmed'), failed })
    },
    onCreated: (created: { id: string }) => {
      toast.success(t('stockTransfers.create.success'))
      navigate(`/stock-transfers/${created.id}`)
    },
  }
}

/** Create from a dialog that stays open: resolves to null once the transfer is open, else to the failure text. */
export function useCreateAndOpenTransfer() {
  const submit = useStockTransferSubmit()
  return async (request: StockTransferCreateRequest) => {
    try {
      submit.onCreated(await submit.create(request))
      return null
    } catch (failure: unknown) {
      return submit.describeError(failure)
    }
  }
}

/** Transfer create stays server-confirmed behind a pending list row (ADR-0036 R1). */
export function useStockTransferPendingCreate(serverRows: StockTransfer[], dataUpdatedAt: number) {
  const pending = useListPendingCreate<StockTransferCreateRequest, StockTransfer>({
    ...useStockTransferSubmit(),
    buildRow: buildPendingTransfer,
    serverRows,
    dataUpdatedAt,
  })
  return { ...pending, ...useReopenedCreate(pending.reopen) }
}
