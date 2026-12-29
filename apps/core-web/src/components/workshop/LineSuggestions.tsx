import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { DataTableSuggestionContext, DataTableSuggestions } from '@/components/data-table/data-table-suggestions'
import { PartStatusBadge } from '@/components/inventory/PartStatusBadge'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { partBrandDescription } from '@/lib/part-line-text'
import { cn, formatCurrency } from '@/lib/utils'
import type { LineHits, LineOption } from './line-suggestion-options'

export type LineSearchState = 'searching' | 'failed' | 'ready'

const GROUPS = {
  labor: 'taskLineEditor.laborGroup',
  part: 'taskLineEditor.partsGroup',
  fee: 'taskLineEditor.feeGroup',
  freeText: 'taskLineEditor.freeTextGroup',
} as const

/** "Meinten Sie" offers parts, and a click types the name into the field again. */
const PART_SUGGESTIONS = { type: 'part', applyAsSearch: true } as const

const HOURS_FORMAT = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
const MIN_SPACE_BELOW = 280

export const suggestionId = (listId: string, option: LineOption) => `${listId}-${option.key}`

function Choice({ title, note, hint, aside }: { title: ReactNode; note?: ReactNode; hint?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex w-full min-w-0 items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="truncate font-medium">{title}</div>
        {note ? <div className="truncate text-xs text-muted-foreground">{note}</div> : null}
        {hint ? <div className="text-xs font-medium">{hint}</div> : null}
      </div>
      {aside ? <div className="shrink-0 text-right text-xs text-muted-foreground">{aside}</div> : null}
    </div>
  )
}

function supersededHint(by: LineHits['parts'][number]['supersededBy'], t: TFunction<'workshop'>) {
  return by ? t('taskLineEditor.supersededBy', { sku: by.supplierPartNumber, qty: formatNumber(by.quantityOnHand) }) : null
}

function choiceOf(option: LineOption, text: string, t: TFunction<'workshop'>): ReactNode {
  switch (option.kind) {
    case 'labor': {
      const { code, description, timeSource, standardHours } = option.operation
      const time =
        timeSource === 'AMBIGUOUS'
          ? t('taskLineEditor.timeChoice.several')
          : t('taskLineEditor.laborHours', { hours: standardHours == null ? '–' : formatNumber(standardHours, HOURS_FORMAT) })
      return <Choice title={description} note={code} aside={time} />
    }
    case 'part': {
      const { part } = option
      return (
        <Choice
          title={partBrandDescription(part.brand, part.description)}
          hint={supersededHint(part.supersededBy, t)}
          note={
            <>
              {part.supplierPartNumber}
              {part.oemNumber ? ` · OEM ${part.oemNumber}` : ''}
              <PartStatusBadge inactive={part.discontinued} discontinued={part.discontinued} />
            </>
          }
          aside={
            <>
              <div>{formatCurrency(part.retailPrice ?? 0)}</div>
              <div>{t('taskLineEditor.stockFree', { free: formatNumber(part.quantityFree), total: formatNumber(part.quantityOnHand) })}</div>
            </>
          }
        />
      )
    }
    case 'fee':
      return <Choice title={option.fee.name} aside={formatCurrency(option.fee.netPrice)} />
    case 'freeText':
      return <Choice title={t(`taskLineEditor.addFreeText.${option.type}`, { text })} />
  }
}

/** Opens upwards when the row sticks above the totals bar and there is no room below it. */
function useOpensUp(listRef: React.RefObject<HTMLDivElement | null>) {
  const [up, setUp] = useState(false)
  useLayoutEffect(() => {
    const row = listRef.current?.parentElement?.getBoundingClientRect()
    if (!row) return
    const chrome = document.querySelector('[data-sticky-bottom-chrome]')?.getBoundingClientRect().top ?? window.innerHeight
    setUp(chrome - row.bottom < MIN_SPACE_BELOW && row.top > MIN_SPACE_BELOW)
  }, [listRef])
  return up
}

interface LineSuggestionsProps {
  id: string
  text: string
  state: LineSearchState
  options: readonly LineOption[]
  activeIndex: number
  onPick: (option: LineOption) => void
  onSearch: (text: string) => void
  onRetry: () => void
}

/** Hits for the typed text. The entry field keeps the focus and moves the mark with the arrow keys. */
export function LineSuggestions({ id, text, state, options, activeIndex, onPick, onSearch, onRetry }: LineSuggestionsProps) {
  const { t } = useTranslation('workshop')
  const boxRef = useRef<HTMLDivElement>(null)
  const up = useOpensUp(boxRef)
  const active = options[activeIndex]
  const activeId = active ? suggestionId(id, active) : null
  // The whole list stays above the totals bar, also when it grows with the hits.
  useEffect(() => {
    boxRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [up, state, options.length])
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])
  const nothingFound = options.every((option) => option.kind === 'freeText')
  const noParts = options.every((option) => option.kind !== 'part')
  return (
    <div
      ref={boxRef}
      className={cn(
        'absolute left-0 z-20 max-h-80 w-full min-w-64 max-w-2xl overflow-y-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md',
        up ? 'bottom-full mb-1' : 'top-full mt-1',
      )}
    >
      {state === 'searching' && <p role="status" className="px-2 py-2 text-muted-foreground">{t('taskLineEditor.searching')}</p>}
      {state === 'failed' && (
        <div role="alert" className="flex items-center justify-between gap-2 px-2 py-1 text-destructive">
          {t('taskLineEditor.searchFailed')}
          <Button type="button" variant="outline" className="min-h-11 pointer-fine:h-8 pointer-fine:min-h-8" data-action-exempt="ui-state" onClick={onRetry}>
            {t('taskLineEditor.searchRetry')}
          </Button>
        </div>
      )}
      {state === 'ready' && nothingFound && <p role="status" className="px-2 py-2 text-muted-foreground">{t('taskLineEditor.noResults')}</p>}
      {state === 'ready' && noParts && (
        <DataTableSuggestionContext.Provider value={PART_SUGGESTIONS}>
          <DataTableSuggestions term={text} onApplySearch={onSearch} />
        </DataTableSuggestionContext.Provider>
      )}
      <div id={id} role="listbox" aria-label={t('taskLineEditor.suggestionsAria')} data-testid="line-suggestions">
        {options.map((option, index) => (
          <div key={option.key} role="presentation">
            {option.kind !== options[index - 1]?.kind && (
              <div role="presentation" className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{t(GROUPS[option.kind])}</div>
            )}
            {/* The entry field keeps the focus and handles the keys (aria-activedescendant). */}
            <button
              type="button"
              id={suggestionId(id, option)}
              role="option"
              tabIndex={-1}
              aria-selected={index === activeIndex}
              className={cn(
                'flex min-h-11 w-full cursor-pointer text-left items-center rounded-sm px-2 py-1 hover:bg-accent/60 pointer-fine:min-h-9',
                index === activeIndex && 'bg-accent text-accent-foreground',
              )}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(option)}
            >
              {choiceOf(option, text, t)}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
