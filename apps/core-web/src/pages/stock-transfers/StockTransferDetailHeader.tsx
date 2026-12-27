import { useMemo, useState, type ComponentProps } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ArrowLeft } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { StorageLocation } from '@/api/locations'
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
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createStockTransferDetailActions,
  type StockTransferDetailActionContext,
  type StockTransferDetailActionRecord,
} from '@/features/actions/stock-transfer-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { formatDateTime, formatNumber } from '@/lib/format'
import { useApproveWithShortfallCheck } from './ApproveShortfallDialog'
import { StockTransferAcceptReturnDialog } from './StockTransferAcceptReturnDialog'
import { StockTransferReturnDialog } from './StockTransferReturnDialog'
import type { TransferAccess } from './stock-transfer-detail-logic'
import { StockTransferDocumentButtons } from './StockTransferDocumentButtons'
import type { SplitRow } from './ship-source-options'
import { findSplitProblem } from './stock-transfer-permissions'
import { hasInvalidShipQty, toShipTransfer } from './ship-quantities'
import { StockTransferEditDialog } from './StockTransferEditDialog'
import { TransferStatusBadge } from './stock-transfer-progress'
import type {
  useFulfilmentActions,
  useRequestActions,
  useTransferLineInputs,
} from './use-stock-transfer-detail'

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
  /** AUT-1683: set when a reason is mandatory; confirm stays off, showing this line, until one is typed. */
  requiredReason?: string
  /** One-tap reasons that fill the field; the text stays editable. */
  quickReasons?: string[]
  quickLabel?: string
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
  requiredReason,
  quickReasons = [],
  quickLabel,
}: ReasonDialogProps) {
  const required = requiredReason !== undefined
  const blocked = required && reason.trim() === '' ? requiredReason : null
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
          <div className="flex flex-col gap-1 sm:items-end">
            <AlertDialogAction
              onClick={onConfirm}
              disabled={blocked !== null}
              aria-describedby={disabledReasonDescribedBy(`${inputId}-blocked`, blocked)}
            >
              {confirmLabel}
            </AlertDialogAction>
            <DisabledReason id={`${inputId}-blocked`} reason={blocked} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

type ShipButtonProps = Pick<
  ComponentProps<typeof RegistryActionButton<StockTransferDetailActionRecord, StockTransferDetailActionContext>>,
  'action' | 'record' | 'runContext' | 'access'
> & {
  pending: boolean
  /** Why shipping is off when no bin split is at fault. */
  blockedReason: string | null
  transfer: StockTransfer
  showShipControls: boolean
  splitByLine: Record<string, SplitRow[]>
}

/** The ship button together with the line that says why it is off: a bin split (AUT-3547) or a missing bin. */
function ShipButton({ pending, blockedReason, transfer, showShipControls, splitByLine, ...button }: ShipButtonProps) {
  const { t } = useTranslation(['inventory'])
  const splitProblem = showShipControls ? findSplitProblem(transfer, splitByLine) : null
  const reason = splitProblem
    ? t('inventory:stockTransfers.detail.split.shipBlocked', {
        assigned: formatNumber(splitProblem.assigned),
        requested: formatNumber(splitProblem.requested),
      })
    : blockedReason

  return (
    <div className="flex flex-col items-end gap-1 empty:hidden">
      <RegistryActionButton
        {...button}
        variant="default"
        showIcon={false}
        className="max-lg:min-h-11"
        aria-busy={pending}
        aria-describedby={disabledReasonDescribedBy('ship-disabled-reason', reason)}
        loading={pending}
      />
      <DisabledReason id="ship-disabled-reason" reason={reason} />
    </div>
  )
}

interface TransferActionButtonsProps {
  transfer: StockTransfer
  access: TransferAccess
  shipReady: boolean
  inputs: ReturnType<typeof useTransferLineInputs>
  requestActions: ReturnType<typeof useRequestActions>
  fulfilmentActions: ReturnType<typeof useFulfilmentActions>
  /** Active bins of the active site, for accepting a return. */
  bins: StorageLocation[]
}

type DetailAction = ReturnType<typeof createStockTransferDetailActions>[number]

interface ReturnStepsProps
  extends Pick<TransferActionButtonsProps, 'transfer' | 'access' | 'fulfilmentActions' | 'bins'> {
  record: StockTransferDetailActionRecord
  runContext: StockTransferDetailActionContext
  actionAccess: ReturnType<typeof useAccess>
  returnAction: DetailAction
  acceptReturnAction: DetailAction
  returnOpen: boolean
  onReturnOpenChange: (open: boolean) => void
  acceptOpen: boolean
  onAcceptOpenChange: (open: boolean) => void
}

/** The way back: the destination announces the return, the source site accepts it (AUT-3543). */
function ReturnSteps({
  transfer,
  access,
  fulfilmentActions,
  bins,
  record,
  runContext,
  actionAccess,
  returnAction,
  acceptReturnAction,
  returnOpen,
  onReturnOpenChange,
  acceptOpen,
  onAcceptOpenChange,
}: ReturnStepsProps) {
  return (
    <>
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
          onOpenChange={onReturnOpenChange}
          transfer={transfer}
          lines={fulfilmentActions.returnLines(transfer)}
          onConfirm={(reason, notes) => void fulfilmentActions.returnUnreceived(transfer, reason, notes)}
        />
      ) : null}

      <RegistryActionButton
        action={acceptReturnAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="default"
        showIcon={false}
        className="max-lg:min-h-11"
        aria-busy={fulfilmentActions.acceptReturnPending}
        loading={fulfilmentActions.acceptReturnPending}
      />

      {access.canAcceptReturn ? (
        <StockTransferAcceptReturnDialog
          open={acceptOpen}
          onOpenChange={onAcceptOpenChange}
          transfer={transfer}
          bins={bins}
          onConfirm={(lines) => void fulfilmentActions.acceptReturn(transfer, lines)}
        />
      ) : null}
    </>
  )
}

interface RequestReasonDialogsProps
  extends Pick<TransferActionButtonsProps, 'transfer' | 'access' | 'requestActions'> {
  rejectOpen: boolean
  onRejectOpenChange: (open: boolean) => void
  cancelOpen: boolean
  onCancelOpenChange: (open: boolean) => void
}

function RequestReasonDialogs({
  transfer,
  access,
  requestActions,
  rejectOpen,
  onRejectOpenChange,
  cancelOpen,
  onCancelOpenChange,
}: RequestReasonDialogsProps) {
  const { t } = useTranslation(['inventory'])

  return (
    <>
      {access.canApprove ? (
        <ReasonDialog
          open={rejectOpen}
          onOpenChange={onRejectOpenChange}
          title={t('inventory:stockTransfers.detail.rejectDialog.title')}
          description={t('inventory:stockTransfers.detail.rejectDialog.description')}
          reasonLabel={t('inventory:stockTransfers.detail.rejectDialog.reason')}
          requiredReason={t('inventory:stockTransfers.detail.rejectDialog.reasonRequired')}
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
      ) : null}

      {access.canCancel ? (
        <ReasonDialog
          open={cancelOpen}
          onOpenChange={onCancelOpenChange}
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
    </>
  )
}

/** Why the ship button is grey: nothing approved or entered, a wrong ship quantity, or a missing source bin. */
function shipBlockedReason(
  transfer: StockTransfer,
  access: TransferAccess,
  shipReady: boolean,
  shipQtyByLine: Record<string, string>,
  t: TFunction<['inventory', 'common']>,
) {
  if (!access.canShip || shipReady) return null
  if (!transfer.lines.some((line) => Number(line.approvedQty) > 0)) {
    return t('inventory:stockTransfers.detail.shipBlockedNothingApproved')
  }
  if (hasInvalidShipQty(transfer, shipQtyByLine)) return t('inventory:stockTransfers.detail.ship.blockedQty')
  return toShipTransfer(transfer, shipQtyByLine).lines.some((line) => Number(line.approvedQty) > 0)
    ? t('inventory:stockTransfers.detail.shipBlockedBin')
    : t('inventory:stockTransfers.detail.ship.blockedNothing')
}

function TransferActionButtons({
  transfer,
  access,
  shipReady,
  inputs,
  requestActions,
  fulfilmentActions,
  bins,
}: TransferActionButtonsProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const actionAccess = useAccess()
  const [rejectOpen, setRejectOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const approveGuard = useApproveWithShortfallCheck({ transfer, access, requestActions, approveQtyByLine: inputs.approveQtyByLine })
  const [returnOpen, setReturnOpen] = useState(false)
  const [acceptOpen, setAcceptOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const shipBlocked = shipBlockedReason(transfer, access, shipReady, inputs.shipQtyByLine, t)

  const actions = useMemo(() => createStockTransferDetailActions(t), [t])
  const [approveAction, rejectAction, cancelAction, shipAction, receiveAction, returnAction, acceptReturnAction, editAction] =
    actions

  const record: StockTransferDetailActionRecord = useMemo(
    () => ({
      ...transfer,
      access,
      shipReady,
      shipPending: fulfilmentActions.shipPending,
      approvePending: requestActions.approvePending,
      receivePending: fulfilmentActions.receivePending,
      returnPending: fulfilmentActions.returnPending,
      acceptReturnPending: fulfilmentActions.acceptReturnPending,
    }),
    [
      access,
      fulfilmentActions.acceptReturnPending,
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
      approve: approveGuard.approve,
      openRejectDialog: () => setRejectOpen(true),
      openCancelDialog: () => setCancelOpen(true),
      ship: (target) => fulfilmentActions.ship(target),
      receive: (target) => fulfilmentActions.receive(target),
      returnUnreceived: (target) => {
        if (fulfilmentActions.hasReturnLines(target)) setReturnOpen(true)
      },
      openAcceptReturnDialog: () => setAcceptOpen(true),
      openEditDialog: () => setEditOpen(true),
    }),
    [approveGuard.approve, fulfilmentActions],
  )

  usePublishCurrentRecordActions(
    'stock_transfer',
    record,
    actions,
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

      <RegistryActionButton
        action={editAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="outline"
        showIcon={false}
        className="max-lg:min-h-11"
      />

      <StockTransferEditDialog open={editOpen} transfer={transfer} onClose={() => setEditOpen(false)} />

      <RegistryActionButton
        action={cancelAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        variant="outline"
        showIcon={false}
        className="max-lg:min-h-11"
      />

      <RequestReasonDialogs
        transfer={transfer}
        access={access}
        requestActions={requestActions}
        rejectOpen={rejectOpen}
        onRejectOpenChange={setRejectOpen}
        cancelOpen={cancelOpen}
        onCancelOpenChange={setCancelOpen}
      />

      <StockTransferDocumentButtons transfer={transfer} access={access} />

      <ShipButton
        action={shipAction}
        record={record}
        runContext={runContext}
        access={actionAccess}
        pending={fulfilmentActions.shipPending}
        blockedReason={shipBlocked}
        transfer={toShipTransfer(transfer, inputs.shipQtyByLine)}
        showShipControls={access.showShipControls}
        splitByLine={inputs.splitByLine}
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

      <ReturnSteps
        transfer={transfer}
        access={access}
        fulfilmentActions={fulfilmentActions}
        bins={bins}
        record={record}
        runContext={runContext}
        actionAccess={actionAccess}
        returnAction={returnAction}
        acceptReturnAction={acceptReturnAction}
        returnOpen={returnOpen}
        onReturnOpenChange={setReturnOpen}
        acceptOpen={acceptOpen}
        onAcceptOpenChange={setAcceptOpen}
      />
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
