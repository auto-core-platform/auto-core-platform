import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import type { AcceptReturnStockTransferPayload, StockTransfer } from '@/api/stock-transfers'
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
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatNumber } from '@/lib/format'
import { formatLocationLabel } from '@/lib/location-label'
import { acceptProblem, buildAcceptRows, toAcceptLines, type AcceptDraft, type AcceptRow } from './accept-return-draft'
import { returningQty } from './stock-transfer-progress'

const DISPOSITIONS = ['RESTOCK', 'BLOCKED'] as const
const REASON_ID = 'accept-return-reason'

interface AcceptRowFieldsProps {
  row: AcceptRow
  damaged: boolean
  bins: StorageLocation[]
  /** With several lines, one that has not arrived can be left out. */
  skippable: boolean
  onChange: (change: AcceptDraft) => void
}

function AcceptRowFields({ row, damaged, bins, skippable, onChange }: AcceptRowFieldsProps) {
  const { t } = useTranslation(['inventory'])
  const { line } = row
  const part = line.sku ?? line.name ?? line.id

  return (
    <fieldset className="space-y-2 rounded-md border p-3" data-testid="accept-return-line">
      <legend className="px-1 text-sm font-medium break-words">{part}</legend>
      {skippable ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={!row.skipped}
            onChange={(event) => onChange({ skipped: !event.target.checked })}
          />
          {t('inventory:stockTransfers.detail.acceptDialog.arrived', { part })}
        </label>
      ) : null}
      {row.skipped ? null : (
        <>
        {line.wrongItemNote ? (
          <p className="break-words text-sm text-warning">
            {t('inventory:stockTransfers.detail.wrongItemFound', {
              item: line.wrongItemNote,
            })}
          </p>
        ) : null}
        <div className="space-y-1">
          <Label htmlFor={`accept-qty-${line.id}`}>
            {t('inventory:stockTransfers.detail.acceptDialog.qty', {
              max: formatNumber(returningQty(line)),
            })}
          </Label>
          <Input
            id={`accept-qty-${line.id}`}
            className="h-11"
            type="number"
            min="0.001"
            step="0.001"
            required
            aria-required
            aria-invalid={row.problem === 'qty' || undefined}
            value={row.qty}
            onChange={(event) => onChange({ qty: event.target.value })}
          />
        </div>
        {damaged ? (
          <p className="text-sm font-medium">{t('inventory:stockTransfers.detail.disposition.BLOCKED')}</p>
        ) : (
          <div className="flex flex-wrap gap-x-4">
            {DISPOSITIONS.map((value) => (
              <label key={value} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`accept-disposition-${line.id}`}
                  className="h-4 w-4"
                  checked={row.disposition === value}
                  onChange={() => onChange({ disposition: value })}
                />
                {t(`inventory:stockTransfers.detail.disposition.${value}`)}
              </label>
            ))}
          </div>
        )}
        {row.disposition === 'RESTOCK' ? (
          <div className="space-y-1">
            <Label htmlFor={`accept-bin-${line.id}`}>{t('inventory:stockTransfers.detail.acceptDialog.binLabel')}</Label>
            <Select value={row.locationId} onValueChange={(locationId) => onChange({ locationId })}>
              <SelectTrigger
                id={`accept-bin-${line.id}`}
                className="h-11 w-full"
                aria-required
                aria-label={t('inventory:stockTransfers.detail.acceptDialog.bin', { part })}
              >
                <SelectValue placeholder={t('inventory:stockTransfers.detail.acceptDialog.missing.bin')} />
              </SelectTrigger>
              <SelectContent>
                {bins.map((bin) => (
                  <SelectItem key={bin.id} value={bin.id}>
                    {formatLocationLabel(bin.code, bin.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        </>
      )}
    </fieldset>
  )
}

interface StockTransferAcceptReturnDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  transfer: StockTransfer
  bins: StorageLocation[]
  onConfirm: (lines: AcceptReturnStockTransferPayload['lines']) => void
}

/** The source site confirms that a return arrived and decides: back on the shelf or damaged and blocked (AUT-3543). */
export function StockTransferAcceptReturnDialog({
  open,
  onOpenChange,
  transfer,
  bins,
  onConfirm,
}: StockTransferAcceptReturnDialogProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const [drafts, setDrafts] = useState<Record<string, AcceptDraft>>({})
  const rows = buildAcceptRows(transfer, drafts, new Set(bins.map((bin) => bin.id)))
  const problem = acceptProblem(rows)
  const disabledReason = problem ? t(`inventory:stockTransfers.detail.acceptDialog.missing.${problem}`) : null

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setDrafts({})
        onOpenChange(next)
      }}
    >
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <div className="flex items-center gap-1">
            <AlertDialogTitle>{t('inventory:stockTransfers.detail.acceptDialog.title')}</AlertDialogTitle>
            <InfoHint label={t('inventory:stockTransfers.detail.acceptDialog.hintLabel')}>
              {t('inventory:stockTransfers.detail.acceptDialog.effect')}
            </InfoHint>
          </div>
          <AlertDialogDescription className="sr-only">
            {t('inventory:stockTransfers.detail.acceptDialog.effect')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {rows.map((row) => (
          <AcceptRowFields
            key={row.line.id}
            row={row}
            damaged={transfer.returnReason === 'TRANSPORT_DAMAGE'}
            bins={bins}
            skippable={rows.length > 1}
            onChange={(change) =>
              setDrafts((current) => ({
                ...current,
                [row.line.id]: { ...current[row.line.id], ...change },
              }))
            }
          />
        ))}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <div className="flex flex-col items-stretch gap-1">
            <AlertDialogAction
              className="min-h-11"
              disabled={Boolean(disabledReason)}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, disabledReason)}
              onClick={() => onConfirm(toAcceptLines(rows))}
            >
              {t('inventory:stockTransfers.detail.acceptDialog.confirm')}
            </AlertDialogAction>
            <DisabledReason id={REASON_ID} reason={disabledReason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
