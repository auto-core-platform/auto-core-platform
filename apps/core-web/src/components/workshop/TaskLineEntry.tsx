import { useId, type RefObject } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PriceNote } from '@/components/parts/PriceNote'
import { Button } from '@/components/ui/button'
import { disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { formatNumber } from '@/lib/format'
import { cn, formatCurrency } from '@/lib/utils'
import { LaborTimeChoice } from './LaborTimeChoice'
import { LineSuggestions, suggestionId } from './LineSuggestions'
import { ADD_REASON_ID, QuickEntryStatus } from './QuickEntryStatus'
import { QuickEntryPrice } from './QuickEntryPrice'
import { PartScanList } from './PartScanList'
import { StagedLaborHint } from './StagedLaborHint'
import type { TaskLineDraft } from './task-line-draft'
import { useTaskLineEntry } from './useTaskLineEntry'

/** 44 px on touch, a compact field with a mouse. */
const ENTRY_FIELD = 'h-11 pointer-fine:h-9'

type Entry = ReturnType<typeof useTaskLineEntry>[0]
type InputRef = RefObject<HTMLInputElement | null>

function StagedPartPrice({ draft }: { draft: TaskLineDraft }) {
  const { t } = useTranslation('workshop')
  if (!draft.priceSource) return null
  return (
    <div className="text-xs" data-testid="staged-part-price">
      {formatCurrency(draft.unitPrice)}
      {draft.lineDiscountPercent ? ` · ${t('taskLineEditor.discountValue', { percent: formatNumber(draft.lineDiscountPercent) })}` : ''}
      <PriceNote {...draft.priceNote} />
    </div>
  )
}

/** Quantity, price of free text and "+ Hinzufügen" of a picked position. */
function StagedLine({ entry, qtyRef, priceRef, staged }: { entry: Entry; qtyRef: InputRef; priceRef: InputRef; staged: TaskLineDraft }) {
  const { t } = useTranslation('workshop')
  const { price, qty, reason, confirm } = entry
  return (
    <>
      <Input
        ref={qtyRef}
        {...qty.inputProps}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return
          event.preventDefault()
          confirm()
        }}
        aria-label={t(price.qtyKeys.aria)}
        inputMode="decimal"
        placeholder={t(price.qtyKeys.placeholder)}
        className={cn(ENTRY_FIELD, 'w-24 text-right')}
      />
      {staged.isFreeText && <QuickEntryPrice price={price} inputRef={priceRef} onAdd={confirm} />}
      <Button
        type="button"
        variant="outline"
        className={cn(ENTRY_FIELD, 'aria-disabled:opacity-60')}
        data-action-exempt="ui-state"
        onClick={confirm}
        aria-disabled={Boolean(reason)}
        aria-describedby={disabledReasonDescribedBy(ADD_REASON_ID, reason)}
      >
        {t('taskLineEditor.add')}
      </Button>
      <div className="basis-full empty:hidden">
        <QuickEntryStatus qtyError={qty.error} addDisabledReason={reason} />
        <LaborTimeChoice draft={staged} onChoose={entry.chooseTime} />
        <StagedLaborHint draft={price.hintDraft} />
        <StagedPartPrice draft={staged} />
      </div>
    </>
  )
}

/** Last row of the list: type or scan, Enter, next. With a mouse it stays above the totals bar. */
export function TaskLineEntry(props: Parameters<typeof useTaskLineEntry>[0]) {
  const { t } = useTranslation('workshop')
  const listId = useId()
  const [entry, searchRef, qtyRef, priceRef] = useTaskLineEntry(props)
  const { search, staged } = entry
  const active = search.options[search.activeIndex]
  return (
    <div
      data-sticky-entry=""
      className="border-t bg-card px-3 py-1.5 text-sm pointer-fine:md:sticky pointer-fine:md:bottom-[var(--sticky-bottom-chrome-exact-h,0px)] pointer-fine:md:z-10"
    >
      <PartScanList taskId={props.taskId} onTake={entry.takeScan} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 grow basis-64">
          <Plus className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            ref={searchRef}
            data-line-entry=""
            role="combobox"
            aria-expanded={search.open}
            aria-controls={search.open ? listId : undefined}
            aria-activedescendant={active ? suggestionId(listId, active) : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            enterKeyHint="enter"
            value={entry.text}
            onChange={(event) => entry.type(event.target.value)}
            onKeyDown={entry.searchKeyDown}
            placeholder={t('taskLineEditor.enterPlaceholder')}
            aria-label={t('taskLineEditor.searchPlaceholder')}
            className={cn(ENTRY_FIELD, 'pl-8')}
          />
          {search.open && (
            <LineSuggestions
              id={listId}
              text={entry.text.trim()}
              state={search.state}
              options={search.options}
              activeIndex={search.activeIndex}
              onPick={entry.pick}
              onSearch={(value) => {
                entry.type(value)
                searchRef.current?.focus()
              }}
              onRetry={search.retry}
            />
          )}
        </div>
        {staged && <StagedLine entry={entry} qtyRef={qtyRef} priceRef={priceRef} staged={staged} />}
      </div>
      <p className="sr-only" role="status">{entry.added}</p>
    </div>
  )
}
