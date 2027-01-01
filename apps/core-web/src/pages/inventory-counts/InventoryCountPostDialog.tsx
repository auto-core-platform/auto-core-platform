import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { UseQueryResult } from '@tanstack/react-query'
import { useInventoryCountPostingPreview, type InventoryCount, type InventoryCountPostingPreview, type InventoryCountPostResult, type InventoryCountStatus, type PostInventoryCountInput } from '@/api/inventory-counts'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { getErrorBody, getErrorMessage, getErrorCode, getErrorStatus, isFiscalPeriodClosed } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'
import { formatSignedCurrency } from './InventoryCountDifferenceSummary'
import { InventoryCountPostingDayField, type PostingDay } from './InventoryCountPostingDayField'
import { InventoryCountPostBlockedLines } from './InventoryCountPostBlockedLines'
import { parseBlockedLines, uncountedLineCount, unvaluedDifferingLines } from './inventory-count-logic'

type PostDialogProps = {
  count: InventoryCount
  open: boolean
  onOpenChange: (open: boolean) => void
  /** `recountLineIds`: blocked lines that are not booked and go into a new count. */
  onPost: (input: PostInventoryCountInput) => Promise<unknown>
  /** Reads the count again; undefined when that fails. */
  onRefetchStatus: () => Promise<InventoryCountStatus | undefined>
  onRequestRecount: (lineIds: string[]) => Promise<unknown>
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

/** Lines another stocktake already posted: named before Buchen, which is not offered; the lines can go straight back to counting. */
function AlreadyBookedBlock({ lines, onRecount, pending }: { lines: InventoryCountPostingPreview['alreadyBooked']; onRecount: () => void; pending: boolean }) {
  const { t } = useTranslation('inventory')
  return (
    <div role="alert" className="space-y-2" data-testid="inventory-count-already-booked-block">
      <p className="text-sm font-medium text-destructive">{t('inventoryCounts.post.blockedAlreadyBooked')}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {lines.map((line) => (
          <li key={line.lineId}>
            {line.sku} @ {line.locationCode} · {line.bookedByCountNumber}
          </li>
        ))}
      </ul>
      <Button variant="secondary" className="min-h-11" disabled={pending} onClick={onRecount} data-action-id={ENTITY_ACTION_IDS.inventoryCountLineRecount} data-testid="inventory-count-recount-blocked">
        {t('inventoryCounts.detail.requestRecount')}
      </Button>
    </div>
  )
}

type PostingDayProps = { postingDay: PostingDay; onPostingDayChange: (day: PostingDay) => void; pending: boolean }

function PostSummary({ preview, count, ...day }: { preview: UseQueryResult<InventoryCountPostingPreview>; count: InventoryCount } & PostingDayProps) {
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
        <InventoryCountPostingDayField preview={preview.data} today={today} value={day.postingDay} onChange={day.onPostingDayChange} disabled={day.pending} />
        {effectiveDate !== today && day.postingDay === 'TODAY' ? (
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

type PostBodyProps = {
  alreadyBooked: InventoryCountPostingPreview['alreadyBooked']
  recount: { run: () => void; pending: boolean }
  shownBlocked: string[]
  shownCode: BlockedCode
  preview: UseQueryResult<InventoryCountPostingPreview>
  count: InventoryCount
  reserved: InventoryCountPostingPreview['blocked']
  day: PostingDayProps
}

/** Already posted by another count, blocked server-side, or the summary; in that order. */
function PostBody({ alreadyBooked, recount, shownBlocked, shownCode, preview, count, reserved, day }: PostBodyProps) {
  const { t } = useTranslation('inventory')
  if (alreadyBooked.length > 0) return <AlreadyBookedBlock lines={alreadyBooked} onRecount={recount.run} pending={recount.pending} />
  if (shownBlocked.length === 0) {
    return (
      <>
        <PostSummary preview={preview} count={count} {...day} />
        {preview.data && reserved.length > 0 ? <InventoryCountPostBlockedLines data={preview.data} /> : null}
      </>
    )
  }
  return (
    <div role="alert" className="space-y-2" data-testid="inventory-count-blocked">
      <p className="text-sm font-medium text-destructive">
        {shownCode === 'INVENTORY_COUNT_POSTING_NO_VALUATION' ? t('inventoryCounts.post.blockedNoValuation') : t('inventoryCounts.post.blocked')}
      </p>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {shownBlocked.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  )
}

/** Gives the blocked lines back to counting, then closes the dialog; a failure stays a toast. */
function useRecountLines(lines: readonly { lineId: string }[], onRequestRecount: (lineIds: string[]) => Promise<unknown>, onDone: () => void) {
  const { t } = useTranslation('inventory')
  const [pending, setPending] = useState(false)
  const run = () => {
    setPending(true)
    onRequestRecount(lines.map((line) => line.lineId))
      .then(onDone, (error: unknown) => toast.error(getErrorMessage(error, t('inventoryCounts.errors.recountFailed'))))
      .finally(() => setPending(false))
  }
  return { pending, run }
}

function parsePostingBlock(error: unknown): { code: BlockedCode; lines: string[] } | null {
  const code = getErrorCode(error)
  if (code !== 'INVENTORY_COUNT_POSTING_BELOW_RESERVED' && code !== 'INVENTORY_COUNT_POSTING_NO_VALUATION') {
    return null
  }
  const lines = parseBlockedLines(getErrorBody(error)?.blockedLines)
  return lines.length > 0 ? { code, lines } : null
}

export function resolvePostingErrorMessage(
  error: unknown,
  messages: { aborted: string; unknownOutcome: string },
): string {
  const bodyCode = getErrorBody(error)?.code
  const status = getErrorStatus(error)
  if (bodyCode === 'HTTP_500' || (!bodyCode && status === 500)) {
    return messages.aborted
  }
  if (typeof bodyCode === 'string' && bodyCode.length > 0) {
    return getErrorMessage(error, messages.aborted)
  }
  if (status !== null && status >= 400 && status < 500) {
    return getErrorMessage(error, messages.aborted)
  }
  return messages.unknownOutcome
}

/**
 * What to show after a failed post, or null when the count is posted after all. A server error can
 * arrive after the commit, so "nothing was posted" is only said while the count is still COMPLETED.
 */
async function resolvePostFailure(
  error: unknown,
  onRefetchStatus: PostDialogProps['onRefetchStatus'],
  messages: { aborted: string; unknownOutcome: string },
): Promise<string | null> {
  const message = resolvePostingErrorMessage(error, messages)
  const httpStatus = getErrorStatus(error)
  if (httpStatus !== null && httpStatus < 500) return message
  const countStatus = await onRefetchStatus().catch(() => undefined)
  if (countStatus === 'POSTED') return null
  return message === messages.aborted && countStatus !== 'COMPLETED' ? messages.unknownOutcome : message
}

/** Success toast; with a recount for the blocked lines it names the new count and opens it. */
function useAnnouncePosted() {
  const { t } = useTranslation('inventory')
  const navigate = useNavigate()
  return (booked: number, result: unknown) => {
    const recount = (result as InventoryCountPostResult | undefined)?.recountCount
    const message = t('inventoryCounts.post.success', { count: booked })
    if (!recount) return void toast.success(message)
    toast.success(`${message} ${t('inventoryCounts.post.recountCreated', { number: recount.countNumber })}`, {
      action: { label: t('inventoryCounts.post.openRecount'), onClick: () => navigate(`/inventory-counts/${recount.id}`) },
    })
  }
}

/** Posts the count; when the server names blocked lines they replace the summary and nothing is posted. */
function usePostCount(
  preview: UseQueryResult<InventoryCountPostingPreview>,
  { onPost, onRefetchStatus, onOpenChange }: Pick<PostDialogProps, 'onPost' | 'onRefetchStatus' | 'onOpenChange'>,
) {
  const { t } = useTranslation('inventory')
  const [blocked, setBlocked] = useState<string[]>([])
  const [blockedCode, setBlockedCode] = useState<BlockedCode>('INVENTORY_COUNT_POSTING_BELOW_RESERVED')
  const [postError, setPostError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [chosenDay, setChosenDay] = useState<PostingDay>('COUNT_DATE')
  const postingDay: PostingDay = preview.data?.countDateBookable ? chosenDay : 'TODAY'
  const announce = useAnnouncePosted()

  const close = (next: boolean) => {
    if (pending && !next) return
    if (!next) {
      setBlocked([])
      setPostError(null)
      setChosenDay('COUNT_DATE')
    }
    onOpenChange(next)
  }

  const post = async () => {
    setPending(true)
    setPostError(null)
    const booked = preview.data?.positionCount ?? 0
    const finish = (result?: unknown) => {
      setBlocked([])
      onOpenChange(false)
      announce(booked, result)
    }
    try {
      finish(await onPost({ recountLineIds: (preview.data?.blocked ?? []).map((line) => line.lineId), postingDay }))
    } catch (error: unknown) {
      const block = parsePostingBlock(error)
      if (block) {
        setBlockedCode(block.code)
        setBlocked(block.lines)
        // Fresh preview: lines reserved meanwhile show up with their orders.
        void preview.refetch?.()
        return
      }
      // Locked while the dialog was open: the count date is no longer offered.
      if (isFiscalPeriodClosed(error)) void preview.refetch?.()
      const message = await resolvePostFailure(error, onRefetchStatus, {
        aborted: t('inventoryCounts.errors.postFailed'),
        unknownOutcome: t('inventoryCounts.errors.postOutcomeUnknown'),
      })
      if (message === null) finish()
      else setPostError(message)
    } finally {
      setPending(false)
    }
  }
  return { blocked, blockedCode, postError, pending, post, close, postingDay, setChosenDay }
}

function PostStatusMessages({
  uncountedCount,
  hasBlock,
  pending,
  postError,
}: {
  uncountedCount: number
  hasBlock: boolean
  pending: boolean
  postError: string | null
}) {
  const { t } = useTranslation('inventory')
  return (
    <>
      {!hasBlock && uncountedCount > 0 ? (
        <p className="text-sm text-destructive" data-testid="inventory-count-post-uncounted">
          {t('inventoryCounts.post.uncounted', { count: uncountedCount })}
        </p>
      ) : null}
      {pending ? (
        <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="inventory-count-post-progress">
          <Spinner className="shrink-0" />
          <span>{t('inventoryCounts.post.postingProgress')}</span>
        </div>
      ) : null}
      {!pending && postError ? (
        <p role="alert" className="text-sm font-medium text-destructive" data-testid="inventory-count-post-error">
          {postError}
        </p>
      ) : null}
    </>
  )
}

function PostDialogFooter({
  hasBlock,
  withRecount,
  recountOnly,
  pending,
  canPost,
  onClose,
  onPost,
}: {
  hasBlock: boolean
  /** Blocked lines stay out and go to a recount; the button says so. */
  withRecount: boolean
  /** Set when nothing can be booked: the primary action is the recount instead. */
  recountOnly: { run: () => void; pending: boolean } | null
  pending: boolean
  canPost: boolean
  onClose: () => void
  onPost: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  return (
    <DialogFooter className="max-sm:gap-2">
      <Button variant="outline" className="max-sm:min-h-11" disabled={pending} onClick={onClose}>
        {hasBlock ? t('common:actions.close') : t('common:actions.cancel')}
      </Button>
      {recountOnly ? (
        <Button className="max-sm:min-h-11" disabled={recountOnly.pending} onClick={recountOnly.run} data-action-id={ENTITY_ACTION_IDS.inventoryCountLineRecount} data-testid="inventory-count-recount-blocked">
          {t('inventory:inventoryCounts.detail.requestRecount')}
        </Button>
      ) : null}
      {hasBlock || recountOnly ? null : (
        <Button className="max-sm:min-h-11" disabled={pending || !canPost} aria-busy={pending} onClick={onPost}>
          {pending ? (
            <>
              <Spinner className="mr-2" />
              {t('inventory:inventoryCounts.post.postingAction')}
            </>
          ) : (
            t(withRecount ? 'inventory:inventoryCounts.post.postOthers' : 'inventory:inventoryCounts.actions.post')
          )}
        </Button>
      )}
    </DialogFooter>
  )
}

/** Lines named instead of the summary: the server's refusal, else differing lines without a valuation basis. */
function resolveNamedBlock(count: InventoryCount, reserved: InventoryCountPostingPreview['blocked'], serverBlocked: string[], serverCode: BlockedCode) {
  // The preview's blocked list, with orders and a way out, replaces the server's bare names.
  if (serverBlocked.length > 0 && (reserved.length === 0 || serverCode !== 'INVENTORY_COUNT_POSTING_BELOW_RESERVED')) {
    return { shownBlocked: serverBlocked, shownCode: serverCode }
  }
  // Blocked lines are not booked, so a missing valuation on them does not matter.
  const reservedIds = new Set(reserved.map((line) => line.lineId))
  const unvalued = unvaluedDifferingLines(count.lines).filter((line) => !reservedIds.has(line.id)).map((line) => `${line.sku} @ ${line.locationCode}`)
  return { shownBlocked: unvalued, shownCode: 'INVENTORY_COUNT_POSTING_NO_VALUATION' as const }
}

/** What keeps lines from being booked, from the preview and from a refused post. */
function resolvePostBlocks(count: InventoryCount, data: InventoryCountPostingPreview | undefined, serverBlocked: string[], serverCode: BlockedCode) {
  const alreadyBooked = data?.alreadyBooked ?? []
  const reserved = data?.blocked ?? []
  const named = resolveNamedBlock(count, reserved, serverBlocked, serverCode)
  const hasBlock = named.shownBlocked.length > 0 || alreadyBooked.length > 0
  // Nothing left to book: the only way forward is to count the blocked lines again.
  const onlyReserved = !hasBlock && reserved.length > 0 && data?.positionCount === 0
  return { ...named, alreadyBooked, reserved, hasBlock, onlyReserved }
}

/** Confirms posting; when the server refuses because stock would fall below reserved, names the blocked lines. Nothing is posted then. */
export function InventoryCountPostDialog({ count, open, onOpenChange, onPost, onRefetchStatus, onRequestRecount }: PostDialogProps) {
  const { t } = useTranslation('inventory')
  const preview = useInventoryCountPostingPreview(count.id, open)
  const { blocked, blockedCode, postError, pending, post, close, postingDay, setChosenDay } = usePostCount(preview, { onPost, onRefetchStatus, onOpenChange })
  const { alreadyBooked, reserved, shownBlocked, shownCode, hasBlock, onlyReserved } = resolvePostBlocks(count, preview.data, blocked, blockedCode)
  const recount = useRecountLines(alreadyBooked.length > 0 ? alreadyBooked : reserved, onRequestRecount, () => close(false))

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent fullScreenOnPhone className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('inventoryCounts.post.title')}</DialogTitle>
        </DialogHeader>
        <PostBody
          alreadyBooked={alreadyBooked}
          recount={recount}
          shownBlocked={shownBlocked}
          shownCode={shownCode}
          preview={preview}
          count={count}
          reserved={reserved}
          day={{ postingDay, onPostingDayChange: setChosenDay, pending }}
        />
        <PostStatusMessages
          uncountedCount={uncountedLineCount(count.lines)}
          hasBlock={hasBlock}
          pending={pending}
          postError={postError}
        />
        <PostDialogFooter
          hasBlock={hasBlock}
          withRecount={reserved.length > 0}
          recountOnly={onlyReserved ? recount : null}
          pending={pending}
          canPost={Boolean(preview.data)}
          onClose={() => close(false)}
          onPost={() => void post()}
        />
      </DialogContent>
    </Dialog>
  )
}
