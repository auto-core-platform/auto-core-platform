import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeftRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { cn } from '@/lib/utils'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import {
  DraftLineRow,
  PartSearch,
  SiteSelect,
  toTransferPayloadLines,
  transferDraftBlocker,
  transferQuantityReason,
} from './stock-transfer-create-parts'
import { contextPayload, TransferContextFields } from './stock-transfer-context-fields'
import { transferQtyInputId } from './stock-transfer-part-combobox'
import { useStockTransferCreateForm, type StockTransferCreatePrefill } from './useStockTransferCreateForm'
import type { StockTransferCreateRequest } from './useStockTransferPendingCreate'
import type { ReopenedCreate } from '@/features/interaction/use-list-pending-create'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

type StockTransferCreateDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * Returns nothing: the dialog closes at once (the list keeps the request in a pending row). Returns a promise: the
   * dialog stays open with its entries until it resolves to null (created), else it shows the resolved failure text.
   */
  onCreate: (input: StockTransferCreateRequest) => void | Promise<string | null>
  prefill?: StockTransferCreatePrefill
  /** A refused create to edit again: opens the dialog with its entries and the refusal shown. */
  draft?: ReopenedCreate<StockTransferCreateRequest> | null
  onDraftConsumed?: () => void
  /** Shown above the form, e.g. transfers of this part that are already open. */
  notice?: ReactNode
}

/** One send at a time; an awaited create closes the dialog only after it succeeded. */
function useAwaitedCreate(
  open: boolean,
  onCreate: StockTransferCreateDialogProps['onCreate'],
  onDone: () => void,
  setRefusal: (message: string | null) => void,
) {
  const submitted = useRef(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (open) submitted.current = false
  }, [open])

  const send = (request: StockTransferCreateRequest) => {
    submitted.current = true
    setRefusal(null)
    const outcome = onCreate(request)
    if (!outcome) return onDone()
    setPending(true)
    void outcome.then((failure) => {
      setPending(false)
      if (failure === null) return onDone()
      submitted.current = false
      setRefusal(failure)
    })
  }

  return { pending, submitted, send }
}

export function StockTransferCreateDialog({
  open,
  onOpenChange,
  onCreate,
  prefill,
  draft,
  onDraftConsumed,
  notice,
}: StockTransferCreateDialogProps) {
  const { t } = useTranslation(['inventory', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const form = useStockTransferCreateForm(open, prefill)
  const [refusal, setRefusal] = useState<string | null>(null)
  const { restore } = form
  useEffect(() => {
    if (!draft) return
    restore(draft.payload.draft)
    setRefusal(draft.message)
    onOpenChange(true)
    onDraftConsumed?.()
  }, [draft, restore, onOpenChange, onDraftConsumed])
  const { fromSiteId, toSiteId, lines, showSourceBin } = form
  const sameSites = Boolean(fromSiteId) && fromSiteId === toSiteId
  const quantityReason = transferQuantityReason(lines, t)

  const { focusLineId, clearFocusLine } = form
  useEffect(() => {
    if (!focusLineId) return
    const input = document.getElementById(transferQtyInputId(focusLineId))
    if (!(input instanceof HTMLInputElement)) return
    input.focus()
    input.select()
    clearFocusLine()
  }, [focusLineId, lines, clearFocusLine])

  const backToSearch = () => document.getElementById('transfer-part-search')?.focus()

  const close = (nextOpen: boolean) => {
    if (!nextOpen) {
      form.reset()
      setRefusal(null)
    }
    onOpenChange(nextOpen)
  }
  const { pending, submitted, send } = useAwaitedCreate(open, onCreate, () => close(false), setRefusal)
  /** Closing while the server has not answered would drop the entries of a failing request. */
  const handleClose = (nextOpen: boolean) => {
    if (!pending) close(nextOpen)
  }

  const handleSubmit = () => {
    if (submitted.current) return
    const blocker = transferDraftBlocker(fromSiteId, toSiteId, lines, t)
    if (blocker) {
      toast.error(blocker)
      return
    }

    let payloadLines
    try {
      payloadLines = toTransferPayloadLines(lines, showSourceBin, t)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('inventory:stockTransfers.create.failed')))
      return
    }

    send({
      draft: { fromSiteId, toSiteId, lines, context: form.context },
      fromSiteId,
      toSiteId,
      lines: payloadLines,
      ...contextPayload(form.context),
      fromSiteName: form.sites.find((site) => site.id === fromSiteId)?.name ?? '',
      toSiteName: form.sites.find((site) => site.id === toSiteId)?.name ?? '',
    })
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent fullScreenOnPhone className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('inventory:stockTransfers.create.title')}</DialogTitle>
        </DialogHeader>

        {notice}

        <div className="grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-start">
          <SiteSelect
            id="transfer-from-site"
            label={t('inventory:stockTransfers.create.fromSite')}
            placeholder={t('inventory:stockTransfers.create.selectSourceSite')}
            value={fromSiteId}
            onChange={form.setFromSiteId}
            sites={form.sites}
          />
          <button
            type="button"
            className={cn(buttonVariants({ variant: 'outline', size: 'icon' }), 'min-h-11 min-w-11 justify-self-center sm:mt-7')}
            aria-label={t('inventory:stockTransfers.create.swapSites')}
            onClick={form.swapSites}
          >
            <ArrowLeftRight className="h-4 w-4 max-sm:rotate-90" aria-hidden="true" />
          </button>
          <SiteSelect
            id="transfer-to-site"
            label={t('inventory:stockTransfers.create.toSite')}
            placeholder={t('inventory:stockTransfers.create.selectDestSite')}
            value={toSiteId}
            onChange={form.setToSiteId}
            sites={form.sites}
            error={sameSites ? t('inventory:stockTransfers.create.sitesMustDiffer') : undefined}
          />
        </div>

        <PartSearch
          query={form.searchQuery}
          onQueryChange={form.setSearchQuery}
          isSearching={form.isSearchingInventory}
          results={form.inventoryResults}
          sourceAvailable={form.sourceResultAvailable}
          destAvailable={form.destResultAvailable}
          onPick={form.addLine}
        />

        {lines.length > 0 ? (
          <div className="mt-4 space-y-3 rounded-md border border-border p-3">
            {lines.map((line) => (
              <DraftLineRow
                key={line.catalogItemId}
                line={line}
                available={form.sourceLineAvailable?.get(line.catalogItemId)}
                showSourceBin={showSourceBin}
                sourceBins={form.sourceBins}
                onEnter={backToSearch}
                onChange={(patch) => form.updateLine(line.catalogItemId, patch)}
              />
            ))}
          </div>
        ) : null}

        <TransferContextFields value={form.context} onChange={form.updateContext} presetOrder={prefill?.workshopOrder} />

        <DialogFooter className="max-sm:gap-2">
          <Button variant="outline" disabled={pending} onClick={() => handleClose(false)}>
            {t('common:actions.cancel')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            {/* In the pinned footer: a failure stays visible however far the body is scrolled. */}
            {refusal ? (
              <p role="alert" className="text-sm text-destructive sm:max-w-md sm:text-right" data-testid="transfer-create-refused">
                {refusal}
              </p>
            ) : null}
            <SubmitButtonPending
              className="max-sm:min-h-11"
              pending={pending}
              disabled={Boolean(quantityReason)}
              describedBy={disabledReasonDescribedBy('transfer-submit-reason', quantityReason)}
              label={t('inventory:actions.submitRequest')}
              onClick={() => { if (!holdsForInvalidDate()) handleSubmit() }}
            />
            <DisabledReason id="transfer-submit-reason" reason={quantityReason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
