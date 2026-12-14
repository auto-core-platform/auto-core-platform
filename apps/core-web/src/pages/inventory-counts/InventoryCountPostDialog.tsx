import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { UseQueryResult } from '@tanstack/react-query'
import { useInventoryCountPostingPreview, type InventoryCount, type InventoryCountPostingPreview } from '@/api/inventory-counts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorBody, getErrorMessage, getErrorCode } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'
import { formatSignedCurrency } from './InventoryCountDifferenceSummary'
import { parseBlockedLines, uncountedLineCount, unvaluedDifferingLines } from './inventory-count-logic'

type PostDialogProps = {
  count: InventoryCount
  open: boolean
  onOpenChange: (open: boolean) => void
  onPost: () => Promise<unknown>
}

type BlockedCode = 'INVENTORY_COUNT_POSTING_BELOW_RESERVED' | 'INVENTORY_COUNT_POSTING_NO_VALUATION'

/** Surplus and shortage apart from the balance, then the largest deviations, so a +/− that nets to zero is still visible. */
function PostBalance({ data, count }: { data: InventoryCountPostingPreview; count: InventoryCount }) {
  const { t } = useTranslation('inventory')
  const names = new Map(count.lines.map((line) => [line.id, `${line.sku} @ ${line.locationCode}`]))
  return (
    <div className="space-y-2" data-testid="inventory-count-post-balance">
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{t('inventoryCounts.post.surplus', { count: data.surplusCount })}</dt>
          <dd className="font-medium tabular-nums" data-testid="inventory-count-post-surplus">{formatSignedCurrency(data.surplusValue)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('inventoryCounts.post.shortage', { count: data.shortageCount })}</dt>
          <dd className="font-medium tabular-nums" data-testid="inventory-count-post-shortage">{formatSignedCurrency(data.shortageValue)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('inventoryCounts.summary.balance')}</dt>
          <dd className="font-medium tabular-nums" data-testid="inventory-count-post-balance-value">{formatSignedCurrency(data.totalValue)}</dd>
        </div>
      </dl>
      {data.topDeviations.length > 0 ? (
        <div>
          <p className="text-xs text-muted-foreground">{t('inventoryCounts.post.topDeviations')}</p>
          <ul className="space-y-0.5 text-sm" data-testid="inventory-count-post-top">
            {data.topDeviations.map((row) => (
              <li key={row.lineId} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{names.get(row.lineId) ?? row.lineId}</span>
                <span className="tabular-nums">{formatSignedCurrency(row.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function PostSummary({ preview, count }: { preview: UseQueryResult<InventoryCountPostingPreview>; count: InventoryCount }) {
  const { t } = useTranslation(['inventory', 'common'])
  if (preview.data) {
    const today = viennaToday()
    const { effectiveDate, movementsSinceEffectiveDate: moved } = preview.data
    return (
      <div className="space-y-2">
        <p className="text-sm" data-testid="inventory-count-post-summary">
          {t('inventory:inventoryCounts.post.summary', {
            count: preview.data.positionCount,
            value: formatCurrency(Number(preview.data.totalValue)),
          })}
        </p>
        <PostBalance data={preview.data} count={count} />
        <p className="text-sm" data-testid="inventory-count-post-booking-date">
          {t('inventory:inventoryCounts.post.bookingDate', { date: formatIsoDateOnly(today) })}
        </p>
        {effectiveDate !== today ? (
          <p role="alert" className="text-sm font-medium text-warning" data-testid="inventory-count-post-stichtag-warning">
            {moved > 0
              ? t('inventory:inventoryCounts.post.stichtagWarning', { count: moved, stichtag: formatIsoDateOnly(effectiveDate) })
              : t('inventory:inventoryCounts.post.stichtagWarningNone', { stichtag: formatIsoDateOnly(effectiveDate) })}
          </p>
        ) : null}
      </div>
    )
  }
  return (
    <p className="text-sm text-muted-foreground" role={preview.isError ? 'alert' : undefined}>
      {preview.isError ? t('inventory:inventoryCounts.errors.postPreviewFailed') : t('common:shell.loading')}
    </p>
  )
}

/** Confirms posting; when the server refuses because stock would fall below reserved, names the blocked lines. Nothing is posted then. */
export function InventoryCountPostDialog({ count, open, onOpenChange, onPost }: PostDialogProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const [blocked, setBlocked] = useState<string[]>([])
  const [blockedCode, setBlockedCode] = useState<BlockedCode>('INVENTORY_COUNT_POSTING_BELOW_RESERVED')
  const unvalued = unvaluedDifferingLines(count.lines).map((line) => `${line.sku} @ ${line.locationCode}`)
  const [pending, setPending] = useState(false)
  const preview = useInventoryCountPostingPreview(count.id, open)

  const close = (next: boolean) => {
    if (!next) setBlocked([])
    onOpenChange(next)
  }

  const post = async () => {
    setPending(true)
    try {
      const booked = preview.data?.positionCount ?? 0
      await onPost()
      close(false)
      toast.success(t('inventory:inventoryCounts.post.success', { count: booked }))
    } catch (error: unknown) {
      const code = getErrorCode(error)
      const blockedLines = code === 'INVENTORY_COUNT_POSTING_BELOW_RESERVED' || code === 'INVENTORY_COUNT_POSTING_NO_VALUATION'
      const lines = blockedLines ? parseBlockedLines(getErrorBody(error)?.blockedLines) : []
      if (blockedLines && lines.length > 0) {
        setBlockedCode(code)
        setBlocked(lines)
      } else toast.error(getErrorMessage(error, t('inventory:inventoryCounts.errors.postFailed')))
    } finally {
      setPending(false)
    }
  }

  const shownBlocked = blocked.length > 0 ? blocked : unvalued
  const shownCode: BlockedCode = blocked.length > 0 ? blockedCode : 'INVENTORY_COUNT_POSTING_NO_VALUATION'

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent fullScreenOnPhone className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('inventory:inventoryCounts.post.title')}</DialogTitle>
        </DialogHeader>
        {shownBlocked.length > 0 ? (
          <div role="alert" className="space-y-2" data-testid="inventory-count-blocked">
            <p className="text-sm font-medium text-destructive">
              {shownCode === 'INVENTORY_COUNT_POSTING_NO_VALUATION' ? t('inventory:inventoryCounts.post.blockedNoValuation') : t('inventory:inventoryCounts.post.blocked')}
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {shownBlocked.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ) : (
          <PostSummary preview={preview} count={count} />
        )}
        {shownBlocked.length === 0 && uncountedLineCount(count.lines) > 0 ? (
          <p className="text-sm text-destructive" data-testid="inventory-count-post-uncounted">
            {t('inventory:inventoryCounts.post.uncounted', { count: uncountedLineCount(count.lines) })}
          </p>
        ) : null}
        <DialogFooter className="max-sm:gap-2">
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => close(false)}>
            {shownBlocked.length > 0 ? t('common:actions.close') : t('common:actions.cancel')}
          </Button>
          {shownBlocked.length === 0 ? (
            <Button className="max-sm:min-h-11" disabled={pending || !preview.data} onClick={() => void post()}>
              {t('inventory:inventoryCounts.actions.post')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
