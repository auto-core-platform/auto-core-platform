import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getErrorMessage, getFieldIssueMessage } from '@/api/api-error'
import { useAuthSession } from '@/api/auth-session'
import {
  useBulkStockLevels,
  type BulkStockLevelRequest,
  type BulkStockLevelResult,
} from '@/api/inventory-stock-levels'
import { useMySites, type MeSite } from '@/api/sites'
import type { InventoryItem } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatNumber } from '@/lib/format'
import { formatGroupedSkus } from './grouped-skus'
import { EMPTY_STOCK_LEVEL, parseStockLevel, type StockLevelDraft } from './stock-level'
import { StockLevelFields } from './StockLevelFields'

type SelectedPart = Pick<InventoryItem, 'id' | 'sku'>
type Mode = 'set' | 'remove'
type Limits = Pick<BulkStockLevelRequest, 'min_stock' | 'refill_to'>

/** Units can be mixed, so fractions are allowed here; the server reports them on parts counted in pieces. */
const MIXED_UNIT = 'l'
const COUNT_KEYS = ['created', 'changed', 'removed', 'unchanged'] as const
const BUTTON_CLASS = 'min-h-11 md:min-h-9'

const changeCount = (result: BulkStockLevelResult) => result.created + result.changed + result.removed

/** The limits to send; an empty refill quantity is left out, so each part keeps its own. */
function limitsOf(mode: Mode, draft: StockLevelDraft): Limits {
  if (mode === 'remove') return { min_stock: null }
  const { min_stock, refill_to } = parseStockLevel(draft, MIXED_UNIT).values
  return refill_to === null ? { min_stock } : { min_stock, refill_to }
}

/** The site to change: the active one unless another is picked. */
function useSiteChoice(open: boolean) {
  const session = useAuthSession(undefined, open)
  const sites = useMySites(open)
  const [picked, setPicked] = useState<string | null>(null)
  const options = sites.data ?? []
  const wanted = picked ?? session.data?.activeSiteId
  const site = options.find((entry) => entry.id === wanted) ?? (options.length === 1 ? options[0] : undefined)
  return { site, options, pick: setPicked, failed: sites.isError }
}

type SiteChoice = ReturnType<typeof useSiteChoice>

function useFormReason(choice: SiteChoice, mode: Mode, draft: StockLevelDraft): string | null {
  const { t } = useTranslation('inventory')
  if (choice.failed && !choice.site) return t('bulk.stockLevel.reasons.sitesFailed')
  if (!choice.site) return t('bulk.stockLevel.reasons.siteMissing')
  if (mode === 'remove') return null
  if (!parseStockLevel(draft, MIXED_UNIT).valid) return t('stockLevel.fixReason')
  return draft.minStock.trim() ? null : t('bulk.stockLevel.reasons.minMissing')
}

function SiteField({ choice }: { choice: SiteChoice }) {
  const { t } = useTranslation('inventory')
  if (choice.options.length < 2) return null
  return (
    <div className="grid gap-2">
      <Label htmlFor="bulk-stock-level-site" className={REQUIRED_LABEL_CLASS}>
        {t('bulk.stockLevel.site')}
      </Label>
      <Select value={choice.site?.id ?? ''} onValueChange={choice.pick}>
        <SelectTrigger id="bulk-stock-level-site" aria-required>
          <SelectValue placeholder={t('bulk.stockLevel.sitePlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {choice.options.map((site) => (
            <SelectItem key={site.id} value={site.id}>
              {site.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function ModeToggle({ mode, onChange }: { mode: Mode; onChange: (next: Mode) => void }) {
  const { t } = useTranslation('inventory')
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={mode}
      onValueChange={(next) => {
        if (next === 'set' || next === 'remove') onChange(next)
      }}
      aria-label={t('bulk.stockLevel.mode')}
    >
      <ToggleGroupItem value="set" className="flex-1">
        {t('bulk.stockLevel.modeSet')}
      </ToggleGroupItem>
      <ToggleGroupItem value="remove" className="flex-1">
        {t('bulk.stockLevel.modeRemove')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

type FormStepProps = {
  partCount: number
  choice: SiteChoice
  mode: Mode
  draft: StockLevelDraft
  pending: boolean
  error: string | null
  onModeChange: (next: Mode) => void
  onDraftChange: (next: StockLevelDraft) => void
  onPreview: () => void
}

function FormStep(props: FormStepProps) {
  const { t } = useTranslation('inventory')
  const reason = useFormReason(props.choice, props.mode, props.draft)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!reason && !props.pending) props.onPreview()
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('bulk.stockLevel.selected', { count: props.partCount })}</p>
      <SiteField choice={props.choice} />
      <ModeToggle mode={props.mode} onChange={props.onModeChange} />
      {props.mode === 'set' ? (
        <StockLevelFields
          idPrefix="bulk"
          info={t('bulk.stockLevel.info')}
          minRequired
          draft={props.draft}
          errors={parseStockLevel(props.draft, MIXED_UNIT).errors}
          onChange={(field, value) => props.onDraftChange({ ...props.draft, [field]: value })}
        />
      ) : (
        <p className="text-sm">{t('bulk.stockLevel.removeNote')}</p>
      )}
      <RequestError message={props.error} />
      <DialogFooter>
        <div className="flex flex-col gap-1 sm:items-end">
          <SubmitButtonPending
            type="submit"
            pending={props.pending}
            disabled={Boolean(reason)}
            describedBy={disabledReasonDescribedBy('bulk-stock-level-preview-reason', reason)}
            label={t('bulk.stockLevel.preview')}
            className={BUTTON_CLASS}
          />
          <DisabledReason id="bulk-stock-level-preview-reason" reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}

function RequestError({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  ) : null
}

/** Refused parts, one line per reason. */
function FailureGroups({ failed, parts }: { failed: BulkStockLevelResult['failed']; parts: SelectedPart[] }) {
  const { t } = useTranslation('inventory')
  if (failed.length === 0) return null
  const skuById = new Map(parts.map((part) => [part.id, part.sku]))
  const skusByCode = new Map<string, string[]>()
  for (const entry of failed) {
    const sku = entry.sku ?? skuById.get(entry.itemId) ?? entry.itemId
    skusByCode.set(entry.code, [...(skusByCode.get(entry.code) ?? []), sku])
  }
  return (
    <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-destructive">
      {[...skusByCode].map(([code, skus]) => (
        <li key={code} className="break-words">
          {t('bulk.stockLevel.failedGroup', {
            count: skus.length,
            skus: formatGroupedSkus(skus, t),
            reason: getFieldIssueMessage(code) || t('bulk.stockLevel.requestFailed'),
          })}
        </li>
      ))}
    </ul>
  )
}

function ResultSummary({ heading, site, result, parts }: {
  heading: string
  site: MeSite
  result: BulkStockLevelResult
  parts: SelectedPart[]
}) {
  const { t } = useTranslation('inventory')
  const rows = [
    ...COUNT_KEYS.map((key) => ({ key, label: t(`bulk.stockLevel.counts.${key}`), count: result[key] })),
    { key: 'failed', label: t('bulk.stockLevel.counts.failed'), count: result.failed.length },
  ]
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-sm font-medium">{heading}</p>
        <p className="break-words text-sm text-muted-foreground">{t('bulk.stockLevel.siteName', { site: site.name })}</p>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        {rows.map((row) => (
          <div key={row.key} className="contents">
            <dt>{row.label}</dt>
            <dd className="text-right tabular-nums">{formatNumber(row.count)}</dd>
          </div>
        ))}
      </dl>
      <FailureGroups failed={result.failed} parts={parts} />
    </div>
  )
}

type PreviewStepProps = {
  site: MeSite
  result: BulkStockLevelResult
  parts: SelectedPart[]
  pending: boolean
  error: string | null
  onBack: () => void
  onConfirm: () => void
}

function PreviewStep({ site, result, parts, pending, error, onBack, onConfirm }: PreviewStepProps) {
  const { t } = useTranslation('inventory')
  const reason = changeCount(result) === 0 ? t('bulk.stockLevel.reasons.nothingToChange') : null
  return (
    <div className="space-y-4">
      <ResultSummary heading={t('bulk.stockLevel.previewHeading')} site={site} result={result} parts={parts} />
      <RequestError message={error} />
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" className={BUTTON_CLASS} disabled={pending} onClick={onBack}>
          {t('bulk.stockLevel.back')}
        </Button>
        <div className="flex flex-col gap-1 sm:items-end">
          <SubmitButtonPending
            pending={pending}
            disabled={Boolean(reason)}
            describedBy={disabledReasonDescribedBy('bulk-stock-level-confirm-reason', reason)}
            label={t('bulk.stockLevel.confirm')}
            className={BUTTON_CLASS}
            onClick={onConfirm}
          />
          <DisabledReason id="bulk-stock-level-confirm-reason" reason={reason} />
        </div>
      </DialogFooter>
    </div>
  )
}

/** What the preview was made for: confirming sends exactly this request. */
type Checked = { request: BulkStockLevelRequest; site: MeSite; result: BulkStockLevelResult }

type BulkStockLevelDialogProps = {
  items: SelectedPart[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
  /** Some parts were refused: the selection narrows to them. */
  onPartial: (remainingIds: string[]) => void
}

/** AUT-4903: sets or removes minimum stock and refill quantity of the selected parts at one site. */
export function BulkStockLevelDialog({ items, open, onOpenChange, onDone, onPartial }: BulkStockLevelDialogProps) {
  const { t } = useTranslation('inventory')
  const mutation = useBulkStockLevels()
  const choice = useSiteChoice(open)
  const [mode, setMode] = useState<Mode>('set')
  const [draft, setDraft] = useState<StockLevelDraft>(EMPTY_STOCK_LEVEL)
  const [checked, setChecked] = useState<Checked | null>(null)
  const error = mutation.isError ? getErrorMessage(mutation.error, t('bulk.stockLevel.requestFailed')) : null

  const close = () => onOpenChange(false)
  const preview = () => {
    const { site } = choice
    if (!site) return
    const request = { siteId: site.id, itemIds: items.map((item) => item.id), ...limitsOf(mode, draft) }
    mutation.mutate({ ...request, dryRun: true }, { onSuccess: (result) => setChecked({ request, site, result }) })
  }
  const finish = (result: BulkStockLevelResult, current: Checked) => {
    if (result.failed.length > 0) {
      setChecked({ ...current, result })
      onPartial(result.failed.map((entry) => entry.itemId))
      return
    }
    toast.success(t('bulk.stockLevel.success', { count: changeCount(result) }))
    close()
    onDone()
  }
  const confirm = (current: Checked) =>
    mutation.mutate(current.request, { onSuccess: (result) => finish(result, current) })
  const back = () => {
    mutation.reset()
    setChecked(null)
  }

  return (
    // A running request must not write its result into a dialog nobody can see.
    <Dialog open={open} onOpenChange={(next) => (next || !mutation.isPending ? onOpenChange(next) : undefined)}>
      <DialogContent aria-describedby={undefined} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{t('bulk.stockLevel.title')}</DialogTitle>
        </DialogHeader>
        {checked === null ? (
          <FormStep
            partCount={items.length}
            choice={choice}
            mode={mode}
            draft={draft}
            pending={mutation.isPending}
            error={error}
            onModeChange={setMode}
            onDraftChange={setDraft}
            onPreview={preview}
          />
        ) : checked.result.applied ? (
          <div className="space-y-4">
            <ResultSummary heading={t('bulk.stockLevel.resultHeading')} site={checked.site} result={checked.result} parts={items} />
            <DialogFooter>
              <Button type="button" variant="outline" className={BUTTON_CLASS} onClick={close}>
                {t('bulk.stockLevel.close')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <PreviewStep
            site={checked.site}
            result={checked.result}
            parts={items}
            pending={mutation.isPending}
            error={error}
            onBack={back}
            onConfirm={() => confirm(checked)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
