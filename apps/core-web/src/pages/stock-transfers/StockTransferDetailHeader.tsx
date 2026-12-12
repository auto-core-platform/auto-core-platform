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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createStockTransferDetailActions,
  type StockTransferDetailActionContext,
  type StockTransferDetailActionDefinition,
  type StockTransferDetailActionRecord,
} from '@/features/actions/stock-transfer-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { formatDateTime } from '@/lib/format'
import { useApproveWithShortfallCheck } from './ApproveShortfallDialog'
import { StockTransferReturnDialog } from './StockTransferReturnDialog'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { TransferStatusBadge } from './stock-transfer-progress'
import { useStockTransferDocumentPrint } from './use-stock-transfer-document-print'
import type { useFulfilmentActions, useRequestActions } from './use-stock-transfer-detail'

interface ReasonDialogProps {
  enabled: boolean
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
  /** AUT-1683: confirm stays off until a non-blank reason is typed. */
  required?: boolean
  /** One-tap reasons that fill the field; the text stays editable. */
  quickReasons?: string[]
  quickLabel?: string
}

function ReasonDialog({
  enabled,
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
  required = false,
  quickReasons = [],
  quickLabel,
}: ReasonDialogProps) {
  if (!enabled) return null
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor={inputId}>{reasonLabel}</Label>
          {quickReasons.length > 0 ? (
            <ToggleGroup
              type="single"
              variant="outline"
              aria-label={quickLabel}
              className="flex-wrap justify-start gap-2"
              value={quickReasons.includes(reason) ? reason : ''}
              onValueChange={(value) => {
                if (value) onReasonChange(value)
              }}
            >
              {quickReasons.map((quick) => (
                <ToggleGroupItem key={quick} value={quick} className="min-h-11">
                  {quick}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null}
          <Input
            id={inputId}
            value={reason}
            required={required}
            maxLength={500}
            onChange={(event) => onReasonChange(event.target.value)}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{dismissLabel}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} disabled={required && reason.trim() === ''}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

interface DocumentButtonsProps {
  actions: StockTransferDetailActionDefinition[]
  record: StockTransferDetailActionRecord
  runContext: StockTransferDetailActionContext
  access: ReturnType<typeof useAccess>
  printPending: boolean
}

/** Packing slip and delivery note: each shows only in the states it is meant for (AUT-1684). */
function StockTransferDocumentButtons({ actions, record, runContext, access, printPending }: DocumentButtonsProps) {
  return (
    <>
      {actions.map((action) => (
        <RegistryActionButton
          key={action.id}
          action={action}
          record={record}
          runContext={runContext}
          access={access}
          variant="outline"
          className="max-lg:min-h-11"
          aria-busy={printPending}
        />
      ))}
    </>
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
  const approveGuard = useApproveWithShortfallCheck({ transfer, access, requestActions, approveQtyByLine })
  const [returnOpen, setReturnOpen] = useState(false)

  const { printPending, printDocument } = useStockTransferDocumentPrint()

  const [
    approveAction,
    rejectAction,
    cancelAction,
    shipAction,
    receiveAction,
    returnAction,
    packingSlipAction,
    deliveryNoteAction,
  ] =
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
      printPending,
    }),
    [
      access,
      fulfilmentActions.receivePending,
      fulfilmentActions.returnPending,
      fulfilmentActions.shipPending,
      printPending,
      requestActions.approvePending,
      shipReady,
      transfer,
    ],
  )

  const runContext: StockTransferDetailActionContext = useMemo(
    () => ({
      approve: approveGuard.approve,
      openRejectDialog: () => setRejectOpen(true),
      openCancelDialog: () => setCancelOpen(true),
      ship: (target) => fulfilmentActions.ship(target),
      receive: (target) => fulfilmentActions.receive(target),
      returnUnreceived: (target) => {
        if (fulfilmentActions.hasReturnLines(target)) setReturnOpen(true)
      },
      printDocument,
    }),
    [approveGuard.approve, fulfilmentActions, printDocument],
  )

  usePublishCurrentRecordActions(
    'stock_transfer',
    record,
    [
      approveAction,
      rejectAction,
      cancelAction,
      shipAction,
      receiveAction,
      returnAction,
      packingSlipAction,
      deliveryNoteAction,
    ],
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

      {approveGuard.dialog}

      <RegistryActionButton
        action={rejectAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="outline"
        showIcon={false}
        className="max-lg:min-h-11"
      />

      <ReasonDialog
          enabled={access.canApprove}
          open={rejectOpen}
          onOpenChange={setRejectOpen}
          title={t('inventory:stockTransfers.detail.rejectDialog.title')}
          description={t('inventory:stockTransfers.detail.rejectDialog.description')}
          reasonLabel={t('inventory:stockTransfers.detail.rejectDialog.reason')}
          required
          quickLabel={t('inventory:stockTransfers.detail.rejectDialog.reasonQuickLabel')}
          quickReasons={[
            t('inventory:stockTransfers.detail.rejectDialog.quickReasons.outOfStock'),
            t('inventory:stockTransfers.detail.rejectDialog.quickReasons.needed'),
            t('inventory:stockTransfers.detail.rejectDialog.quickReasons.wrongPart'),
          ]}
          inputId="reject-reason"
          reason={requestActions.rejectReason}
          onReasonChange={requestActions.setRejectReason}
          dismissLabel={t('inventory:actions.keepRequest')}
          confirmLabel={t('inventory:actions.reject')}
          onConfirm={() => void requestActions.reject(transfer)}
        />

      <RegistryActionButton
        action={cancelAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="outline"
        showIcon={false}
        className="max-lg:min-h-11"
      />

      <ReasonDialog
          enabled={access.canCancel}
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

      <StockTransferDocumentButtons
        actions={[packingSlipAction, deliveryNoteAction]}
        record={record}
        runContext={runContext}
        access={actionAccess}
        printPending={printPending}
      />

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
