import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { StockTransfer } from '@/api/stock-transfers'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createStockTransferDetailActions,
  type StockTransferDetailActionContext,
  type StockTransferDetailActionRecord,
} from '@/features/actions/stock-transfer-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { formatDateTime } from '@/lib/format'
import { ApproveShortfallDialog } from './ApproveShortfallDialog'
import { buildPartialApprovalQty, findApprovalShortfalls } from './stock-transfer-approval-shortfall'
import { StockTransferReturnDialog } from './StockTransferReturnDialog'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { TransferStatusBadge } from './stock-transfer-progress'
import type { useFulfilmentActions, useRequestActions } from './use-stock-transfer-detail'

interface ReasonDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  reasonLabel: string
  inputId: string
  reason: string
  onReasonChange: (reason: string) => void
  dismissLabel: string
  confirmLabel: string
  onConfirm: () => void
}

function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  reasonLabel,
  inputId,
  reason,
  onReasonChange,
  dismissLabel,
  confirmLabel,
  onConfirm,
}: ReasonDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor={inputId}>{reasonLabel}</Label>
          <Input
            id={inputId}
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{dismissLabel}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

interface TransferActionButtonsProps {
  transfer: StockTransfer
  access: TransferAccess
  shipReady: boolean
  requestActions: ReturnType<typeof useRequestActions>
  fulfilmentActions: ReturnType<typeof useFulfilmentActions>
  approveQtyByLine: Record<string, string>
}

function TransferActionButtons({
  transfer,
  access,
  shipReady,
  requestActions,
  fulfilmentActions,
  approveQtyByLine,
}: TransferActionButtonsProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const actionAccess = useAccess()
  const [rejectOpen, setRejectOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [shortfallOpen, setShortfallOpen] = useState(false)
  const shortfalls = useMemo(
    () => findApprovalShortfalls(transfer, approveQtyByLine),
    [transfer, approveQtyByLine],
  )
  const [returnOpen, setReturnOpen] = useState(false)

  const [approveAction, rejectAction, cancelAction, shipAction, receiveAction, returnAction] =
    useMemo(() => createStockTransferDetailActions(t), [t])

  const record: StockTransferDetailActionRecord = useMemo(
    () => ({
      ...transfer,
      access,
      shipReady,
      shipPending: fulfilmentActions.shipPending,
      approvePending: requestActions.approvePending,
      receivePending: fulfilmentActions.receivePending,
      returnPending: fulfilmentActions.returnPending,
    }),
    [
      access,
      fulfilmentActions.receivePending,
      fulfilmentActions.returnPending,
      fulfilmentActions.shipPending,
      requestActions.approvePending,
      shipReady,
      transfer,
    ],
  )

  const runContext: StockTransferDetailActionContext = useMemo(
    () => ({
      approve: (target) => {
        if (shortfalls.length > 0) {
          setShortfallOpen(true)
          return
        }
        return requestActions.approve(target)
      },
      openRejectDialog: () => setRejectOpen(true),
      openCancelDialog: () => setCancelOpen(true),
      ship: (target) => fulfilmentActions.ship(target),
      receive: (target) => fulfilmentActions.receive(target),
      returnUnreceived: (target) => {
        if (fulfilmentActions.hasReturnLines(target)) setReturnOpen(true)
      },
    }),
    [fulfilmentActions, requestActions, shortfalls],
  )

  usePublishCurrentRecordActions(
    'stock_transfer',
    record,
    [approveAction, rejectAction, cancelAction, shipAction, receiveAction, returnAction],
    runContext,
    actionAccess,
    transfer.transferNumber,
  )

  return (
    <div className="flex flex-wrap justify-end gap-2">
      <RegistryActionButton
        action={approveAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="default"
        showIcon={false}
        className="max-lg:min-h-11"
        aria-busy={requestActions.approvePending}
        loading={requestActions.approvePending}
      />

      {access.canApprove && shortfalls.length > 0 ? (
        <ApproveShortfallDialog
          shortfalls={shortfalls}
          open={shortfallOpen}
          onOpenChange={setShortfallOpen}
          onApproveAnyway={() => void requestActions.approve(transfer)}
          onApproveAvailable={() =>
            void requestActions.approve(transfer, buildPartialApprovalQty(shortfalls))
          }
        />
      ) : null}

      <RegistryActionButton
        action={rejectAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="outline"
        showIcon={false}
      />

      {access.canApprove ? (
        <ReasonDialog
          open={rejectOpen}
          onOpenChange={setRejectOpen}
          title={t('inventory:stockTransfers.detail.rejectDialog.title')}
          description={t('inventory:stockTransfers.detail.rejectDialog.description')}
          reasonLabel={t('inventory:stockTransfers.detail.rejectDialog.reasonOptional')}
          inputId="reject-reason"
          reason={requestActions.rejectReason}
          onReasonChange={requestActions.setRejectReason}
          dismissLabel={t('inventory:actions.keepRequest')}
          confirmLabel={t('inventory:actions.reject')}
          onConfirm={() => void requestActions.reject(transfer)}
        />
      ) : null}

      <RegistryActionButton
        action={cancelAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="outline"
        showIcon={false}
      />

      {access.canCancel ? (
        <ReasonDialog
          open={cancelOpen}
          onOpenChange={setCancelOpen}
          title={t('inventory:stockTransfers.detail.cancelDialog.title')}
          description={t('inventory:stockTransfers.detail.cancelDialog.description')}
          reasonLabel={t('inventory:stockTransfers.detail.cancelDialog.reasonOptional')}
          inputId="cancel-reason"
          reason={requestActions.cancelReason}
          onReasonChange={requestActions.setCancelReason}
          dismissLabel={t('inventory:actions.keepTransfer')}
          confirmLabel={t('inventory:actions.cancelTransfer')}
          onConfirm={() => void requestActions.cancel(transfer)}
        />
      ) : null}

      <RegistryActionButton
        action={shipAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="default"
        showIcon={false}
        className="max-lg:min-h-11"
        aria-busy={fulfilmentActions.shipPending}
        loading={fulfilmentActions.shipPending}
      />

      <RegistryActionButton
        action={receiveAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="default"
        showIcon={false}
        className="max-lg:min-h-11"
        aria-busy={fulfilmentActions.receivePending}
        loading={fulfilmentActions.receivePending}
      />

      {/* Receive and return are separate steps: the return sits apart and is confirmed in a dialog (AUT-1677). */}
      <div className="flex basis-full justify-end border-t pt-2 sm:basis-auto sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
        <RegistryActionButton
          action={returnAction}
          record={record}
          runContext={runContext}
          access={actionAccess}
          variant="outline"
          showIcon={false}
          className="max-lg:min-h-11"
          aria-busy={fulfilmentActions.returnPending}
          loading={fulfilmentActions.returnPending}
        />
      </div>

      {access.canReturn ? (
        <StockTransferReturnDialog
          open={returnOpen}
          onOpenChange={setReturnOpen}
          transfer={transfer}
          lines={fulfilmentActions.returnLines(transfer)}
          onConfirm={(reason) => void fulfilmentActions.returnUnreceived(transfer, reason)}
        />
      ) : null}
    </div>
  )
}

export function StockTransferDetailHeader(props: TransferActionButtonsProps) {
  const { t } = useTranslation(['inventory'])
  const { transfer } = props

  return (
    <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link to="/stock-transfers" aria-label={t('inventory:stockTransfers.detail.backAriaLabel')}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div>
          <h1 className="flex items-center gap-3 text-2xl font-semibold tracking-tight">
            {transfer.transferNumber}
            <TransferStatusBadge transfer={transfer} />
          </h1>
          <p className="text-muted-foreground">
            {t('inventory:stockTransfers.detail.requestedAt', {
              date: formatDateTime(transfer.createdAt),
            })}
          </p>
        </div>
      </div>

      <TransferActionButtons {...props} />
    </div>
  )
}
