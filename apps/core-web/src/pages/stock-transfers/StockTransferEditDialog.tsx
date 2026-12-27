import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventory } from '@/api/inventory'
import { useUpdateStockTransfer, type StockTransfer } from '@/api/stock-transfers'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { holdsForInvalidDate } from '@/components/ui/date-guard'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { formatQuantityInput } from '@/lib/format'
import { parseGermanQuantity } from '@/lib/german-quantity'
import { contextPayload, TransferContextFields, type TransferContextDraft } from './stock-transfer-context-fields'
import { DraftLineRow, PartSearch, transferQuantityReason, type DraftLine } from './stock-transfer-create-parts'
import { useTransferPartStock } from './useTransferPartStock'

function draftLines(transfer: StockTransfer): DraftLine[] {
  return transfer.lines.map((line) => ({
    catalogItemId: line.catalogItemId,
    sku: line.sku ?? line.catalogItemId,
    name: line.name ?? '',
    unit: line.unit ?? undefined,
    requestedQty: formatQuantityInput(line.requestedQty),
  }))
}

/** The whole request as the form holds it; an emptied field is sent as null and removed. */
function updatePayload(expectedVersion: number, lines: DraftLine[], context: TransferContextDraft) {
  return {
    expectedVersion,
    lines: lines.map((line) => ({
      catalogItemId: line.catalogItemId,
      requestedQty: parseGermanQuantity(line.requestedQty),
    })),
    note: null,
    neededBy: null,
    workshopOrderId: null,
    ...contextPayload(context),
  }
}

/** The draft starts from the transfer as it was when the dialog opened, so a concurrent change is refused. */
function useEditDraft(transfer: StockTransfer) {
  const [initial] = useState(transfer)
  const [lines, setLines] = useState(() => draftLines(initial))
  const [context, setContext] = useState<TransferContextDraft>(() => ({
    note: initial.note ?? '',
    neededBy: initial.neededBy ?? '',
    workshopOrderId: initial.workshopOrderId ?? '',
  }))
  const [query, setQuery] = useState('')
  const { data: inventory, isFetching } = useInventory(
    { search: query, pageSize: 8 },
    { enabled: query.trim().length > 0 },
  )
  const stock = useTransferPartStock(true, initial.fromSiteId, initial.toSiteId, inventory?.data, lines)

  return {
    initial,
    lines,
    context,
    query,
    setQuery,
    isFetching,
    stock,
    updateContext: (patch: Partial<TransferContextDraft>) => setContext((current) => ({ ...current, ...patch })),
    addLine: (item: { id: string; sku: string; name: string; unit?: string }) => {
      setQuery('')
      setLines((current) =>
        current.some((line) => line.catalogItemId === item.id)
          ? current
          : [...current, { catalogItemId: item.id, sku: item.sku, name: item.name, unit: item.unit, requestedQty: '1' }],
      )
    },
    updateLine: (catalogItemId: string, patch: Partial<DraftLine>) =>
      setLines((current) =>
        current.map((line) => (line.catalogItemId === catalogItemId ? { ...line, ...patch } : line)),
      ),
    removeLine: (catalogItemId: string) =>
      setLines((current) => current.filter((line) => line.catalogItemId !== catalogItemId)),
  }
}

type EditDialogProps = { transfer: StockTransfer; onClose: () => void }

/** AUT-3553: change a requested transfer instead of cancelling it and typing everything again. */
export function StockTransferEditDialog({ open, ...props }: EditDialogProps & { open: boolean }) {
  // Mounted only while open, so every opening starts from the current transfer.
  return open ? <EditDialogBody {...props} /> : null
}

function EditDialogBody({ transfer, onClose }: EditDialogProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const draft = useEditDraft(transfer)
  const update = useUpdateStockTransfer(transfer.id)
  const [refusal, setRefusal] = useState<string | null>(null)
  const reason =
    draft.lines.length === 0
      ? t('inventory:stockTransfers.edit.noLines')
      : transferQuantityReason(draft.lines, t)

  const save = async () => {
    if (holdsForInvalidDate()) return
    setRefusal(null)
    try {
      await update.mutateAsync(updatePayload(draft.initial.version, draft.lines, draft.context))
      toast.success(t('inventory:stockTransfers.edit.saved'))
      onClose()
    } catch (error: unknown) {
      setRefusal(getErrorMessage(error, t('inventory:stockTransfers.errors.updateFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open || update.isPending ? undefined : onClose())}>
      <DialogContent fullScreenOnPhone className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('inventory:stockTransfers.edit.title')}</DialogTitle>
        </DialogHeader>

        <PartSearch
          query={draft.query}
          onQueryChange={draft.setQuery}
          isSearching={draft.isFetching}
          results={draft.stock.sortedResults}
          sourceAvailable={draft.stock.sourceResultAvailable}
          destAvailable={draft.stock.destResultAvailable}
          onPick={draft.addLine}
        />

        <div className="mt-3 space-y-3 rounded-md border border-border p-3">
          {draft.lines.map((line) => (
            <DraftLineRow
              key={line.catalogItemId}
              line={line}
              available={draft.stock.sourceLineAvailable?.get(line.catalogItemId)}
              showSourceBin={false}
              sourceBins={[]}
              onChange={(patch) => draft.updateLine(line.catalogItemId, patch)}
              onRemove={() => draft.removeLine(line.catalogItemId)}
            />
          ))}
        </div>

        <TransferContextFields
          value={draft.context}
          onChange={draft.updateContext}
          presetOrder={
            transfer.workshopOrderId && transfer.workshopOrderNumber
              ? { id: transfer.workshopOrderId, number: transfer.workshopOrderNumber }
              : undefined
          }
        />

        <DialogFooter className="max-sm:gap-2">
          <Button variant="outline" className="max-sm:min-h-11" disabled={update.isPending} onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            {refusal ? (
              <p role="alert" className="text-sm text-destructive sm:max-w-md sm:text-right">
                {refusal}
              </p>
            ) : null}
            <SubmitButtonPending
              className="max-sm:min-h-11"
              pending={update.isPending}
              disabled={Boolean(reason)}
              describedBy={disabledReasonDescribedBy('transfer-edit-reason', reason)}
              label={t('inventory:stockTransfers.edit.save')}
              onClick={() => void save()}
            />
            <DisabledReason id="transfer-edit-reason" reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
