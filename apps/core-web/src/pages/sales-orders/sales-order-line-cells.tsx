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
import { formatQuantityLocalized } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import { CardLabel, LINE_NUMBER, LINE_PICKED } from './sales-order-line-layout'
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

/** "Bereitgelegt" and its reset for one line; each shows only when it has something to do. */
function LinePickButtons({
  item,
  onReleaseLine,
  onPickLine,
}: {
  item: StoredLine
  onReleaseLine?: LineCallback
  onPickLine?: LineCallback
}) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const pickAction = useMemo(() => createSalesOrderLinePickAction(t), [t])
  const releaseAction = useMemo(() => createSalesOrderLineReleasePicksAction(t), [t])
  const pickContext = useMemo(() => (onPickLine ? { onPickLine } : null), [onPickLine])
  const releaseContext = useMemo(() => (onReleaseLine ? { onReleaseLine } : null), [onReleaseLine])
  const buttonProps = {
    record: item,
    access,
    variant: 'ghost',
    size: 'icon',
    label: '',
    iconClassName: 'mr-0',
    className:
      'min-h-11 min-w-11 text-muted-foreground line-table:pointer-fine:size-7 line-table:pointer-fine:min-h-7 line-table:pointer-fine:min-w-7',
  } as const

  return (
    <>
      {releaseContext && (
        <RegistryActionButton
          {...buttonProps}
          action={releaseAction}
          runContext={releaseContext}
          aria-label={t('orders.detail.releaseLinePicks')}
          title={t('orders.detail.releaseLinePicks')}
        />
      )}
      {pickContext && (
        <RegistryActionButton
          {...buttonProps}
          action={pickAction}
          runContext={pickContext}
          aria-label={t('orders.detail.pickLine')}
          title={t('orders.detail.pickLine')}
        />
      )}
    </>
  )
}

/** "0 von 2", or a check mark with the quantity once all of it is set aside. */
function PickedQuantity({ itemId, picked, quantity }: { itemId?: string; picked: number; quantity: number }) {
  const { t, i18n } = useTranslation('sales')
  const format = (value: number) => formatQuantityLocalized(value, i18n.language)
  const complete = quantity > 0 && picked >= quantity
  return (
    <span
      data-testid={itemId ? `sales-order-picked-${itemId}` : undefined}
      className="inline-flex items-center gap-1 whitespace-nowrap"
    >
      {complete ? (
        <>
          <Check role="img" aria-label={t('orders.detail.pickedComplete')} className="size-4 text-success" />
          {format(picked)}
        </>
      ) : (
        t('orders.detail.pickedOf', { picked: format(picked), quantity: format(quantity) })
      )}
    </span>
  )
}

/** How much of the line is set aside; free text and labor have nothing to set aside. */
export function LinePickedCell({
  item,
  quantity,
  hasPart,
  className,
  onReleaseLine,
  onPickLine,
}: {
  /** The stored line; unset until a new line is saved. */
  item?: StoredLine
  quantity: number
  hasPart: boolean
  /** Height of the content, to stand level with the cells beside it. */
  className?: string
  onReleaseLine?: LineCallback
  onPickLine?: LineCallback
}) {
  const { t } = useTranslation('sales')
  const picked = Number(item?.picked_quantity ?? 0)
  return (
    <div role="cell" className={cn('min-w-0', LINE_PICKED, LINE_NUMBER)}>
      <CardLabel>{t('orders.detail.columns.picked')}</CardLabel>
      <span className={cn('flex items-center gap-1 line-table:justify-end line-table:gap-0.5', className)}>
        {item && <LinePickButtons item={item} onReleaseLine={onReleaseLine} onPickLine={onPickLine} />}
        {hasPart || picked > 0 ? <PickedQuantity itemId={item?.id} picked={picked} quantity={quantity} /> : '–'}
      </span>
    </div>
  )
}
