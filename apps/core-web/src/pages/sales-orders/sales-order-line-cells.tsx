import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import type { SalesOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createSalesOrderLinePickAction,
  createSalesOrderLineReleasePicksAction,
} from '@/features/actions/sales-order-row-actions'
import { formatIsoDatePartsLocalized, formatQuantityLocalized } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import type { LineState } from './sales-order-line-state'
import { CardLabel, LINE_STATE } from './sales-order-line-layout'
import { menuEntry, type MenuEntry } from './SalesOrderMoreMenu'
import { useLineState, type StateLine } from './sales-order-supply-context'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'
import type { PartStock } from './sales-order-stock'

type StoredLine = SalesOrder['items'][number]
type LineCallback = (itemId: string) => void | Promise<void>

const FACT = "relative pl-3 before:absolute before:left-1 before:content-['·']"

/** Part number and stock of a line on one line of text below its description. */
export function LinePartFacts({ sku, stock, testId }: { sku?: string; stock?: PartStock; testId?: string }) {
  if (!sku && !stock) return null
  return (
    <div className="min-w-0 overflow-hidden text-xs text-muted-foreground">
      {/* The dot belongs to the start of an entry and lies outside the box on the first one of a row, also after a wrap. */}
      <p className="-ml-3 flex flex-wrap items-baseline">
        {sku ? (
          <span className={FACT}>
            <span data-testid={testId}>{sku}</span>
          </span>
        ) : null}
        {stock ? (
          <span className={FACT}>
            <SalesOrderStockBadge {...stock} quiet />
          </span>
        ) : null}
      </p>
    </div>
  )
}

/** Grey rests, blue runs, yellow needs a step soon, red blocks, green is done; always with its text. */
const TONE: Record<LineState['kind'], string> = {
  none: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
  waiting: 'text-muted-foreground',
  partly: 'text-muted-foreground',
  prepared: 'text-warning',
  ordered: 'text-info',
  missing: 'text-destructive',
  ready: 'text-success',
  collected: 'text-success',
}

function useStateText(state: LineState, quantity: number): string {
  const { t, i18n } = useTranslation('sales')
  const format = (value: number) => formatQuantityLocalized(value, i18n.language)
  switch (state.kind) {
    case 'none':
    case 'unknown':
      return '–'
    case 'missing':
      return t('orders.detail.lineState.missing', { count: state.missing, quantity: format(state.missing) })
    case 'partly':
      return t('orders.detail.lineState.partly', { picked: format(state.picked), quantity: format(quantity) })
    case 'ordered':
      if (state.overdueSince) return t('orders.detail.lineState.late')
      if (!state.expected) return t('orders.detail.lineState.ordered')
      return t('orders.detail.lineState.arrives', {
        date: formatIsoDatePartsLocalized(state.expected, i18n.language, { weekday: 'short', day: '2-digit', month: '2-digit' }),
      })
    default:
      return t(`orders.detail.lineState.${state.kind}`)
  }
}

/** "Bereitgelegt" of one line, only while there is something to set aside. */
function LinePickButton({ item, onPickLine }: { item: StoredLine; onPickLine: LineCallback }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const action = useMemo(() => createSalesOrderLinePickAction(t), [t])
  const context = useMemo(() => ({ onPickLine }), [onPickLine])
  return (
    <RegistryActionButton
      action={action}
      record={item}
      runContext={context}
      access={access}
      variant="ghost"
      size="icon"
      label=""
      iconClassName="mr-0"
      className="min-h-11 min-w-11 shrink-0 text-muted-foreground line-table:pointer-fine:size-7 line-table:pointer-fine:min-h-7 line-table:pointer-fine:min-w-7"
      aria-label={t('orders.detail.pickLine')}
      title={t('orders.detail.pickLine')}
    />
  )
}

/** "Stand": exactly one statement about the part, and the step that sets it aside (AUT-4741). */
export function LineStateCell({
  item,
  line,
  stock,
  className,
  onPickLine,
}: {
  /** The stored line; unset until a new line is saved. */
  item?: StoredLine
  line: Pick<StateLine, 'catalogItemId' | 'hasPart' | 'quantity'>
  stock?: PartStock
  /** Height of the content, to stand level with the cells beside it. */
  className?: string
  onPickLine?: LineCallback
}) {
  const { t } = useTranslation('sales')
  const state = useLineState({ ...line, id: item?.id, picked: Number(item?.picked_quantity ?? 0) }, stock)
  const text = useStateText(state, line.quantity)
  const late = state.kind === 'ordered' && state.overdueSince !== null
  return (
    <div role="cell" className={cn('min-w-0', LINE_STATE)}>
      <CardLabel>{t('orders.detail.columns.state')}</CardLabel>
      <span className={cn('flex items-center justify-between gap-1', className)}>
        <span
          data-testid={item ? `sales-order-line-state-${item.id}` : undefined}
          data-state={state.kind}
          className={cn('inline-flex min-w-0 items-center gap-1 text-xs font-medium', late ? 'text-warning' : TONE[state.kind])}
        >
          {state.kind === 'ready' || state.kind === 'collected' ? <Check aria-hidden="true" className="size-4 shrink-0" /> : null}
          {text}
        </span>
        {item && onPickLine ? <LinePickButton item={item} onPickLine={onPickLine} /> : null}
      </span>
    </div>
  )
}

/** "Position zurücksetzen" for the line menu; none while nothing is set aside. */
export function useReleaseEntry(item: StoredLine | undefined, onReleaseLine: LineCallback | undefined): MenuEntry[] {
  const { t } = useTranslation('sales')
  const access = useAccess()
  return item && onReleaseLine
    ? menuEntry(createSalesOrderLineReleasePicksAction(t), item, { onReleaseLine }, access)
    : []
}
