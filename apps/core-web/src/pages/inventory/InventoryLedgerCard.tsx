import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { InventoryTransaction } from '@/api/types'
import { InventoryLedgerLoadMore } from '@/components/inventory/InventoryLedgerLoadMore'
import { InventoryReverseDialog } from '@/components/inventory/InventoryReverseDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency, formatDateTime, formatIsoDateOnly } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { LedgerReference } from './LedgerReference'
import { isManualReceipt, purchaseOrderReversalPath } from './ledger-reversal'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  formatInventoryTransactionType,
  formatStockAdjustmentReason,
} from '@/lib/i18n/enum-labels'
import { formatLocationLabel, nameContainsCode } from '@/lib/location-label'

type InventoryLedgerCardProps = {
  itemId?: string
  canManage?: boolean
  /** AUT-3137: unit cost and value of each booking, only with `stock.cost.read`. */
  showCost?: boolean
  transactions: InventoryTransaction[] | undefined
  isLoading: boolean
  error: unknown
  highlightTransactionId?: string
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  loadMoreFailed?: boolean
  onLoadMore?: () => void
}

const HIGHLIGHT_CLASS = 'bg-accent/60 ring-1 ring-inset ring-primary'

function highlightProps(transactionId: string, highlightId?: string) {
  if (!highlightId || transactionId !== highlightId) return {}
  return {
    'aria-current': 'true' as const,
    'data-highlighted': 'true',
    className: HIGHLIGHT_CLASS,
  }
}

function formatUnitCost(costBasis: string | null | undefined): string | null {
  if (costBasis === null || costBasis === undefined) return null
  return formatCurrency(costBasis, 'EUR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

function formatExtendedValue(extendedValue: string | null | undefined): string | null {
  if (extendedValue === null || extendedValue === undefined) return null
  return formatCurrency(extendedValue)
}

function formatLedgerLocation(location: { code?: string; name: string } | null | undefined): string | null {
  if (!location) return null
  if (!location.code || nameContainsCode(location.name, location.code)) return location.name
  return formatLocationLabel(location.code, location.name)
}

/** Reason plus note; null when both are empty so no label or placeholder is rendered. */
function formatReasonCell(transaction: InventoryTransaction): string | null {
  if (!transaction.reason) {
    return transaction.note ? transaction.note : null
  }
  const label = formatStockAdjustmentReason(transaction.reason)
  return transaction.note ? `${label} — ${transaction.note}` : label
}

/** AUT-4534: goods sold over the counter that came back before billing are a positive SALE_ISSUE; AUT-4827: the same for issued workshop parts. */
function formatLedgerType(t: TFunction<'inventory'>, transaction: InventoryTransaction): string {
  if (Number(transaction.quantity) > 0) {
    if (transaction.type === 'SALE_ISSUE') return t('ledger.saleReturn')
    if (transaction.type === 'WORKSHOP_CONSUMPTION') return t('ledger.workshopReturn')
  }
  return formatInventoryTransactionType(transaction.type)
}

function formatBalanceAfter(
  transaction: InventoryTransaction,
  formatQuantity: (quantity: number, unit?: string | null) => string,
): string | null {
  return transaction.balance_after == null ? null : formatQuantity(Number(transaction.balance_after), transaction.item?.unit)
}

function canReverseTransaction(transaction: InventoryTransaction, canManage: boolean, itemId?: string): boolean {
  return Boolean(
    canManage &&
      itemId &&
      (transaction.type === 'ADJUSTMENT' || isManualReceipt(transaction)) &&
      // AUT-3542: a transfer loss sits on the in-transit location and cannot be reversed there.
      transaction.reference?.kind !== 'STOCK_TRANSFER' &&
      !transaction.reversal_of_transaction_id &&
      !transaction.reversed_by_transaction_id,
  )
}

function PurchaseOrderReversalLink({ transaction }: { transaction: InventoryTransaction }) {
  const { t } = useTranslation('inventory')
  const path = purchaseOrderReversalPath(transaction)
  if (!path) return null
  return (
    <Button asChild variant="link" size="sm" className="min-h-11 px-0 lg:min-h-0">
      <Link to={path}>{t('ledger.reverseInOrder')}</Link>
    </Button>
  )
}

function useHighlightedMovement({
  highlightTransactionId,
  transactions,
  isLoading,
  error,
}: {
  highlightTransactionId?: string
  transactions: InventoryTransaction[] | undefined
  isLoading: boolean
  error: unknown
}) {
  const contentRef = React.useRef<HTMLDivElement>(null)
  const scrolledFor = React.useRef<string | null>(null)
  const highlightFound = Boolean(highlightTransactionId && transactions?.some((tx) => tx.id === highlightTransactionId))

  React.useEffect(() => {
    if (!highlightTransactionId || !highlightFound || scrolledFor.current === highlightTransactionId) return
    scrolledFor.current = highlightTransactionId
    contentRef.current
      ?.querySelectorAll<HTMLElement>('[data-highlighted="true"]')
      .forEach((node) => node.scrollIntoView?.({ block: 'center' }))
  }, [highlightTransactionId, highlightFound])

  const movementMissing = Boolean(highlightTransactionId && !isLoading && !error && transactions && !highlightFound)
  return { contentRef, movementMissing }
}

function TransactionBadges({ transaction }: { transaction: InventoryTransaction }) {
  const { t } = useTranslation('inventory')
  return (
    <>
      {transaction.reversal_of_transaction_id ? (
        <Badge variant="secondary">{t('ledger.reversalOfBadge')}</Badge>
      ) : null}
      {transaction.reversed_by_transaction_id ? (
        <Badge variant="outline">{t('ledger.reversedBadge')}</Badge>
      ) : null}
    </>
  )
}

/** AUT-4893: the accounting day of a stocktake difference, when it is not the day it was entered. */
function LedgerPostingDate({ transaction }: { transaction: InventoryTransaction }) {
  const { t } = useTranslation('inventory')
  const day = transaction.posting_date
  if (!day || day === viennaToday(new Date(transaction.createdAt))) return null
  return (
    <div className="text-xs text-muted-foreground" data-testid="ledger-posting-date">
      {t('ledger.postingDate', { date: formatIsoDateOnly(day) })}
    </div>
  )
}

function LedgerMobileField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span>
      {label}: <span className="text-foreground">{children}</span>
    </span>
  )
}

/** Card details; a field without a value is left out entirely (no label, no placeholder). */
function LedgerMobileDetails({
  transaction,
  formatQuantity,
  showCost,
}: {
  transaction: InventoryTransaction
  formatQuantity: (quantity: number, unit?: string | null) => string
  showCost: boolean
}) {
  const { t } = useTranslation('inventory')
  const cost = showCost ? formatUnitCost(transaction.cost_basis) : null
  const value = showCost ? formatExtendedValue(transaction.extended_value) : null
  const reason = formatReasonCell(transaction)
  const balance = formatBalanceAfter(transaction, formatQuantity)
  const location = formatLedgerLocation(transaction.location)
  return (
    <>
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <div>
          {formatDateTime(transaction.createdAt)}
          <LedgerPostingDate transaction={transaction} />
        </div>
        {cost || value ? (
          <span className="tabular-nums">
            {[cost && `${t('ledger.columns.cost')}: ${cost}`, value && `${t('ledger.columns.value')}: ${value}`].filter(Boolean).join(' · ')}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {reason ? <LedgerMobileField label={t('ledger.columns.reason')}>{reason}</LedgerMobileField> : null}
        {transaction.created_by_name ? (
          <LedgerMobileField label={t('ledger.columns.by')}>{transaction.created_by_name}</LedgerMobileField>
        ) : null}
        {balance ? <LedgerMobileField label={t('ledger.columns.balanceAfter')}>{balance}</LedgerMobileField> : null}
        {transaction.reference ? (
          <LedgerMobileField label={t('ledger.columns.reference')}>
            <LedgerReference reference={transaction.reference} />
          </LedgerMobileField>
        ) : null}
        {location ? <LedgerMobileField label={t('ledger.columns.location')}>{location}</LedgerMobileField> : null}
      </div>
    </>
  )
}

function InventoryLedgerMobileList({
  transactions,
  canManage,
  itemId,
  highlightId,
  onReverseClick,
  showCost,
}: {
  showCost: boolean
  transactions: InventoryTransaction[]
  canManage: boolean
  itemId?: string
  highlightId?: string
  onReverseClick: (id: string) => void
}) {
  const { t } = useTranslation('inventory')
  const formatQuantity = useQuantityWithUnit()
  return (
    <ul data-testid="inventory-ledger-mobile-list" className="divide-y divide-border lg:hidden">
      {transactions.map((transaction) => {
        const quantity = Number(transaction.quantity)
        const reversible = canReverseTransaction(transaction, canManage, itemId)
        return (
          <li
            key={transaction.id}
            {...highlightProps(transaction.id, highlightId)}
            className={`space-y-1.5 px-4 py-3 text-sm ${transaction.id === highlightId ? HIGHLIGHT_CLASS : ''}`}
          >
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-foreground">
                  {formatLedgerType(t, transaction)}
                </span>
                <TransactionBadges transaction={transaction} />
              </div>
              <span className="shrink-0 text-base font-bold tabular-nums">
                {quantity > 0 ? '+' : ''}
                {formatQuantity(quantity, transaction.item?.unit)}
              </span>
            </div>
            <LedgerMobileDetails transaction={transaction} formatQuantity={formatQuantity} showCost={showCost} />
            {reversible ? (
              <div className="pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  data-action-id={ENTITY_ACTION_IDS.inventoryTransactionReverse}
                  onClick={() => onReverseClick(transaction.id)}
                >
                  {t('ledger.reverseAction')}
                </Button>
              </div>
            ) : null}
            {canManage ? <PurchaseOrderReversalLink transaction={transaction} /> : null}
          </li>
        )
      })}
    </ul>
  )
}

function InventoryLedgerTable({
  transactions,
  emptyOrStatusMessage,
  canManage,
  itemId,
  highlightId,
  onReverseClick,
  showCost,
}: {
  showCost: boolean
  transactions: InventoryTransaction[] | undefined
  emptyOrStatusMessage: string | null
  canManage: boolean
  itemId?: string
  highlightId?: string
  onReverseClick: (id: string) => void
}) {
  const { t } = useTranslation('inventory')
  const formatQuantity = useQuantityWithUnit()
  const showActions = Boolean(canManage && itemId)

  return (
    <div className="hidden lg:block">
      <Table scrollCue className="[&_th]:px-1.5 [&_td]:px-1.5" data-testid="inventory-ledger-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t('ledger.columns.date')}</TableHead>
            <TableHead>{t('ledger.columns.type')}</TableHead>
            <TableHead>{t('ledger.columns.reference')}</TableHead>
            <TableHead>{t('ledger.columns.location')}</TableHead>
            <TableHead className="text-right">{t('ledger.columns.qty')}</TableHead>
            {showCost ? <TableHead className="text-right">{t('ledger.columns.cost')}</TableHead> : null}
            {showCost ? <TableHead className="text-right">{t('ledger.columns.value')}</TableHead> : null}
            <TableHead>{t('ledger.columns.reason')}</TableHead>
            {showActions ? <TableHead className="text-right">{t('ledger.columns.actions')}</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {emptyOrStatusMessage ? (
            <TableRow>
              <TableCell colSpan={6 + (showCost ? 2 : 0) + (showActions ? 1 : 0)} className="py-6 text-center text-muted-foreground">
                {emptyOrStatusMessage}
              </TableCell>
            </TableRow>
          ) : (
            transactions!.map((transaction) => {
              const quantity = Number(transaction.quantity)
              const reversible = canReverseTransaction(transaction, canManage, itemId)
              return (
                <TableRow key={transaction.id} {...highlightProps(transaction.id, highlightId)}>
                  <TableCell className="max-w-24 whitespace-normal break-words">
                    <div>{formatDateTime(transaction.createdAt)}</div>
                    <LedgerPostingDate transaction={transaction} />
                    {transaction.created_by_name ? (
                      <div className="text-xs text-muted-foreground" data-testid="ledger-author">
                        {transaction.created_by_name}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="max-w-28 whitespace-normal">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{formatLedgerType(t, transaction)}</span>
                      <TransactionBadges transaction={transaction} />
                    </div>
                  </TableCell>
                  <TableCell className="max-w-32 whitespace-normal break-words">
                    <LedgerReference reference={transaction.reference} />
                  </TableCell>
                  <TableCell className="max-w-32 whitespace-normal break-words">
                    {formatLedgerLocation(transaction.location)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    <div>
                      {quantity > 0 ? '+' : ''}
                      {formatQuantity(quantity, transaction.item?.unit)}
                    </div>
                    {transaction.balance_after == null ? null : (
                      <div
                        className="text-xs text-muted-foreground"
                        title={t('ledger.columns.balanceAfter')}
                        data-testid="ledger-balance-after"
                      >
                        {t('ledger.balanceAfterShort', { qty: formatBalanceAfter(transaction, formatQuantity) })}
                      </div>
                    )}
                  </TableCell>
                  {showCost ? (
                    <>
                      <TableCell className="text-right tabular-nums">
                        {formatUnitCost(transaction.cost_basis)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatExtendedValue(transaction.extended_value)}
                      </TableCell>
                    </>
                  ) : null}
                  <TableCell className="max-w-40 whitespace-normal break-words">{formatReasonCell(transaction)}</TableCell>
                  {showActions ? (
                    <TableCell className="text-right">
                      {reversible ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-action-id={ENTITY_ACTION_IDS.inventoryTransactionReverse}
                          onClick={() => onReverseClick(transaction.id)}
                        >
                          {t('ledger.reverseAction')}
                        </Button>
                      ) : null}
                      <PurchaseOrderReversalLink transaction={transaction} />
                    </TableCell>
                  ) : null}
                </TableRow>
              )
            })
          )}
        </TableBody>
      </Table>
    </div>
  )
}

function ledgerStatusMessage(
  t: TFunction<['inventory', 'common']>,
  { isLoading, error, transactions }: { isLoading: boolean; error: unknown; transactions?: InventoryTransaction[] },
): string | null {
  if (isLoading) return t('ledger.loadingLedger')
  if (error) return t('ledger.loadLedgerFailed')
  return transactions?.length ? null : t('ledger.noLedgerActivity')
}

export function InventoryLedgerCard({
  itemId,
  canManage = false,
  showCost = false,
  transactions,
  isLoading,
  error,
  highlightTransactionId,
  hasNextPage = false,
  isFetchingNextPage = false,
  loadMoreFailed = false,
  onLoadMore,
}: InventoryLedgerCardProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const [reverseTargetId, setReverseTargetId] = React.useState<string | null>(null)
  const { contentRef, movementMissing } = useHighlightedMovement({ highlightTransactionId, transactions, isLoading, error })

  const emptyOrStatusMessage = ledgerStatusMessage(t, { isLoading, error, transactions })

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('ledger.stockLedgerTitle')}</CardTitle>
      </CardHeader>
      <CardContent ref={contentRef} className="flex-1 p-0">
        {movementMissing ? (
          <p role="status" className="px-4 pt-3 text-sm text-muted-foreground">
            {t('ledger.movementNotFound')}
          </p>
        ) : null}
        {emptyOrStatusMessage ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground lg:hidden">{emptyOrStatusMessage}</p>
        ) : (
          <InventoryLedgerMobileList
            transactions={transactions!}
            canManage={canManage}
            itemId={itemId}
            highlightId={highlightTransactionId}
            onReverseClick={setReverseTargetId}
            showCost={showCost}
          />
        )}

        <InventoryLedgerTable
          transactions={transactions}
          emptyOrStatusMessage={emptyOrStatusMessage}
          canManage={canManage}
          itemId={itemId}
          highlightId={highlightTransactionId}
          onReverseClick={setReverseTargetId}
          showCost={showCost}
        />
        <InventoryLedgerLoadMore
          visible={hasNextPage && !emptyOrStatusMessage}
          isFetching={isFetchingNextPage}
          failed={loadMoreFailed}
          onLoadMore={onLoadMore}
        />
      </CardContent>

      <InventoryReverseDialog
        itemId={itemId}
        targetId={reverseTargetId}
        isReceipt={transactions?.some((tx) => tx.id === reverseTargetId && tx.type === 'PURCHASE_RECEIPT') ?? false}
        onClose={() => setReverseTargetId(null)}
      />
    </Card>
  )
}
