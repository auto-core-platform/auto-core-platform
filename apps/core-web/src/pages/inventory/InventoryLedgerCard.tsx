import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReverseInventoryTransaction } from '@/api/inventory'
import type { InventoryTransaction } from '@/api/types'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime, formatNumber } from '@/lib/format'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  formatInventoryTransactionType,
  formatStockAdjustmentReason,
} from '@/lib/i18n/enum-labels'

type InventoryLedgerCardProps = {
  itemId?: string
  canManage?: boolean
  transactions: InventoryTransaction[] | undefined
  isLoading: boolean
  error: unknown
  highlightTransactionId?: string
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

function formatUnitCost(costBasis: string | null | undefined, emDash: string): string {
  if (costBasis === null || costBasis === undefined) return emDash
  return `${formatNumber(costBasis, { minimumFractionDigits: 2, maximumFractionDigits: 4 })} €`
}

function formatExtendedValue(extendedValue: string | null | undefined, emDash: string): string {
  if (extendedValue === null || extendedValue === undefined) return emDash
  return formatCurrency(extendedValue)
}

function formatLedgerLocation(
  location: { code?: string; name: string } | null | undefined,
  t: TFunction<'inventory'>,
  emDash: string,
): string {
  if (!location) return emDash
  return location.code ? t('shared.locationCodeName', { code: location.code, name: location.name }) : location.name
}

function formatReasonCell(transaction: InventoryTransaction, emDash: string): string {
  if (!transaction.reason) {
    return transaction.note ? transaction.note : emDash
  }
  const label = formatStockAdjustmentReason(transaction.reason)
  return transaction.note ? `${label} — ${transaction.note}` : label
}

function formatBalanceAfter(transaction: InventoryTransaction, emDash: string): string {
  return transaction.balance_after == null ? emDash : formatNumber(transaction.balance_after)
}

function canReverseTransaction(transaction: InventoryTransaction, canManage: boolean, itemId?: string): boolean {
  return Boolean(
    canManage &&
      itemId &&
      transaction.type === 'ADJUSTMENT' &&
      !transaction.reversal_of_transaction_id &&
      !transaction.reversed_by_transaction_id,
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

function InventoryLedgerMobileList({
  transactions,
  canManage,
  itemId,
  emDash,
  highlightId,
  onReverseClick,
}: {
  transactions: InventoryTransaction[]
  canManage: boolean
  itemId?: string
  emDash: string
  highlightId?: string
  onReverseClick: (id: string) => void
}) {
  const { t } = useTranslation('inventory')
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
                  {formatInventoryTransactionType(transaction.type)}
                </span>
                <TransactionBadges transaction={transaction} />
              </div>
              <span className="shrink-0 text-base font-bold tabular-nums">
                {quantity > 0 ? '+' : ''}
                {quantity}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
              <span>{formatDateTime(transaction.createdAt)}</span>
              <span className="tabular-nums">
                {t('ledger.columns.cost')}: {formatUnitCost(transaction.cost_basis, emDash)} ·{' '}
                {t('ledger.columns.value')}: {formatExtendedValue(transaction.extended_value, emDash)}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>
                {t('ledger.columns.reason')}:{' '}
                <span className="text-foreground">{formatReasonCell(transaction, emDash)}</span>
              </span>
              <span>
                {t('ledger.columns.by')}:{' '}
                <span className="text-foreground">{transaction.created_by_name ?? t('ledger.systemUser')}</span>
              </span>
              <span>
                {t('ledger.columns.balanceAfter')}:{' '}
                <span className="text-foreground tabular-nums">{formatBalanceAfter(transaction, emDash)}</span>
              </span>
              <span>
                {t('ledger.columns.reference')}:{' '}
                <span className="break-all text-foreground">{transaction.reference_id ?? emDash}</span>
              </span>
              <span>
                {t('ledger.columns.location')}:{' '}
                <span className="text-foreground">{formatLedgerLocation(transaction.location, t, emDash)}</span>
              </span>
            </div>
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
  emDash,
  highlightId,
  onReverseClick,
}: {
  transactions: InventoryTransaction[] | undefined
  emptyOrStatusMessage: string | null
  canManage: boolean
  itemId?: string
  emDash: string
  highlightId?: string
  onReverseClick: (id: string) => void
}) {
  const { t } = useTranslation('inventory')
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
            <TableHead className="text-right">{t('ledger.columns.cost')}</TableHead>
            <TableHead className="text-right">{t('ledger.columns.value')}</TableHead>
            <TableHead>{t('ledger.columns.reason')}</TableHead>
            {showActions ? <TableHead className="text-right">{t('ledger.columns.actions')}</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {emptyOrStatusMessage ? (
            <TableRow>
              <TableCell colSpan={showActions ? 9 : 8} className="py-6 text-center text-muted-foreground">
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
                    <div className="text-xs text-muted-foreground" data-testid="ledger-author">
                      {transaction.created_by_name ?? t('ledger.systemUser')}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-28 whitespace-normal">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{formatInventoryTransactionType(transaction.type)}</span>
                      <TransactionBadges transaction={transaction} />
                    </div>
                  </TableCell>
                  <TableCell className="max-w-32 whitespace-normal break-words">{transaction.reference_id ?? emDash}</TableCell>
                  <TableCell className="max-w-32 whitespace-normal break-words">
                    {formatLedgerLocation(transaction.location, t, emDash)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <div>
                      {quantity > 0 ? '+' : ''}
                      {quantity}
                    </div>
                    <div
                      className="text-xs text-muted-foreground"
                      title={t('ledger.columns.balanceAfter')}
                      data-testid="ledger-balance-after"
                    >
                      {t('ledger.balanceAfterShort', { qty: formatBalanceAfter(transaction, emDash) })}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatUnitCost(transaction.cost_basis, emDash)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatExtendedValue(transaction.extended_value, emDash)}
                  </TableCell>
                  <TableCell className="max-w-40 whitespace-normal break-words">{formatReasonCell(transaction, emDash)}</TableCell>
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
                      ) : (
                        emDash
                      )}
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

export function InventoryLedgerCard({
  itemId,
  canManage = false,
  transactions,
  isLoading,
  error,
  highlightTransactionId,
}: InventoryLedgerCardProps) {
  const { t } = useTranslation(['inventory', 'common'])
  const emDash = t('shared.emDash')
  const [reverseTargetId, setReverseTargetId] = React.useState<string | null>(null)
  const reverseMutation = useReverseInventoryTransaction(itemId ?? '')
  const { contentRef, movementMissing } = useHighlightedMovement({ highlightTransactionId, transactions, isLoading, error })

  const emptyOrStatusMessage = isLoading
    ? t('ledger.loadingLedger')
    : error
      ? t('ledger.loadLedgerFailed')
      : !transactions || transactions.length === 0
        ? t('ledger.noLedgerActivity')
        : null

  const handleConfirmReverse = async () => {
    if (!reverseTargetId) return
    try {
      await reverseMutation.mutateAsync(reverseTargetId)
      toast.success(t('ledger.reverseSuccess'))
      setReverseTargetId(null)
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('ledger.reverseFailed')))
    }
  }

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
            emDash={emDash}
            highlightId={highlightTransactionId}
            onReverseClick={setReverseTargetId}
          />
        )}

        <InventoryLedgerTable
          transactions={transactions}
          emptyOrStatusMessage={emptyOrStatusMessage}
          canManage={canManage}
          itemId={itemId}
          emDash={emDash}
          highlightId={highlightTransactionId}
          onReverseClick={setReverseTargetId}
        />
      </CardContent>

      <AlertDialog open={Boolean(reverseTargetId)} onOpenChange={(next) => { if (!next) setReverseTargetId(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ledger.reverseConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('ledger.reverseConfirmDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-11">
              {t('common:actions.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              className="max-sm:min-h-11"
              disabled={reverseMutation.isPending}
              onClick={() => void handleConfirmReverse()}
            >
              {t('ledger.reverseAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
