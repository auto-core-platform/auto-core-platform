import * as React from 'react'
import { useEffect } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { motion } from 'framer-motion'
import { useInventoryHistory, useInventoryItem, useInventoryItemBySku } from '@/api/inventory'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { AdjustInventoryStockDialog } from '@/components/inventory/AdjustInventoryStockDialog'
import { EditInventoryItemDialog } from '@/components/inventory/EditInventoryItemDialog'
import { MoveInventoryStockDialog } from '@/components/inventory/MoveInventoryStockDialog'
import { ReceiveInventoryStockDialog } from '@/components/inventory/ReceiveInventoryStockDialog'
import { InventoryMovementHistoryCard } from '@/components/inventory/InventoryMovementHistoryCard'
import { InventoryOtherSitesCard } from '@/components/inventory/InventoryOtherSitesCard'
import { InventoryStockByLocationCard } from '@/components/inventory/InventoryStockByLocationCard'
import { InventoryItemInfoCard } from '@/components/inventory/InventoryItemInfoCard'
import { InventoryCostSummaryFields } from '@/components/inventory/InventoryCostSummaryFields'
import { InventoryLifecycleActions } from '@/components/inventory/InventoryLifecycleActions'
import { resolveInventoryListReturn } from '@/features/inventory/inventory-list-return'
import { canManageInventoryItems } from '@/features/inventory/inventory-management-permissions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { InventoryLedgerCard } from './InventoryLedgerCard'
import { InventoryItemNotFound } from './InventoryItemNotFound'
import { getErrorStatus } from '@/lib/error-utils'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { canCreateStockTransfer, canMoveStock } from '@/features/actions/action-role-predicates'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { PartLabelDialog, type PartLabelRequest } from '@/features/labels/PartLabelDialog'

type LedgerItem = NonNullable<ReturnType<typeof useInventoryItem>['data']> | NonNullable<ReturnType<typeof useInventoryItemBySku>['data']>

function InventoryLedgerHeaderActions({
  canManage,
  canMove,
  item,
  detailReady,
  onReceive,
  onAdjust,
  onMove,
  onEdit,
  onPrintLabel,
}: {
  canManage: boolean
  canMove: boolean
  item: LedgerItem | null
  detailReady: boolean
  onReceive: () => void
  onAdjust: () => void
  onMove: () => void
  onEdit: () => void
  onPrintLabel: () => void
}) {
  const { t } = useTranslation('inventory')
  if (!item) return null

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
      <div className="grid grid-flow-col auto-cols-fr gap-2 empty:hidden sm:contents">
      {canManage ? (
        <>
      <Button
        variant="outline"
        size="sm"
        className="max-sm:min-h-11 max-sm:px-2"
        data-action-id={ENTITY_ACTION_IDS.inventoryItemReceive}
        onClick={onReceive}
      >
        {t('actions.receive')}
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="max-sm:min-h-11 max-sm:px-2"
        data-action-id={ENTITY_ACTION_IDS.inventoryItemAdjust}
        onClick={onAdjust}
      >
        {t('actions.adjust')}
      </Button>
        </>
      ) : null}
      {canMove ? (
        <Button
          variant="outline"
          size="sm"
          className="max-sm:min-h-11 max-sm:px-2"
          data-action-id={ENTITY_ACTION_IDS.inventoryItemMove}
          onClick={onMove}
        >
          {t('moveStock.action')}
        </Button>
      ) : null}
      {canManage ? (
      <Button
        size="sm"
        className="max-sm:min-h-11 max-sm:px-2"
        data-action-id={ENTITY_ACTION_IDS.inventoryItemEdit}
        disabled={!detailReady}
        onClick={onEdit}
      >
        {t('actions.edit')}
      </Button>
      ) : null}
      </div>
      <Button
        variant="outline"
        size="sm"
        className="max-sm:min-h-11 max-sm:px-2"
        data-action-id={ENTITY_ACTION_IDS.inventoryItemPrintLabel}
        onClick={onPrintLabel}
      >
        {t('labels.print')}
      </Button>
    </div>
  )
}

function InventoryItemInfoColumn({
  item,
  isItemLoading,
}: {
  item: LedgerItem | null
  isItemLoading: boolean
}) {
  const { t } = useTranslation('inventory')
  if (item) {
    return (
      <motion.div layoutId="item-info-card" className="min-w-0" transition={{ duration: 0.35, ease: 'easeInOut' }}>
        <InventoryItemInfoCard
          item={item}
          variant="expanded"
          className="h-full flex flex-col"
          contentClassName="flex-1"
          costInfo={<InventoryCostSummaryFields item={item} />}
        />
      </motion.div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('ledger.itemInfoTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {isItemLoading ? t('ledger.loadingItemDetails') : t('ledger.itemDetailsUnavailable')}
      </CardContent>
    </Card>
  )
}

function InventoryLedgerDialogs({
  itemId,
  item,
  detailItem,
  canManage,
  receiveOpen,
  receiveQuantity,
  returnCreditNoteId,
  onReceiveOpenChange,
  adjustOpen,
  onAdjustOpenChange,
  editOpen,
  onEditOpenChange,
  onPrintLabel,
}: {
  itemId: string
  item: LedgerItem | null
  detailItem: ReturnType<typeof useInventoryItem>['data']
  canManage: boolean
  receiveOpen: boolean
  receiveQuantity?: string
  returnCreditNoteId?: string
  onReceiveOpenChange: (open: boolean) => void
  adjustOpen: boolean
  onAdjustOpenChange: (open: boolean) => void
  editOpen: boolean
  onEditOpenChange: (open: boolean) => void
  onPrintLabel: (request: PartLabelRequest) => void
}) {
  if (!item || !canManage) return null

  return (
    <>
      <ReceiveInventoryStockDialog itemId={itemId} open={receiveOpen} defaultQuantity={receiveQuantity} creditNoteId={returnCreditNoteId} onOpenChange={onReceiveOpenChange} onPrintLabel={onPrintLabel} />
      <AdjustInventoryStockDialog itemId={itemId} open={adjustOpen} onOpenChange={onAdjustOpenChange} />
      {detailItem ? (
        <EditInventoryItemDialog item={detailItem} open={editOpen} onOpenChange={onEditOpenChange} />
      ) : null}
    </>
  )
}

/**
 * Receive dialog state lives in the URL (`?receive=1&quantity=N`, set by the credit-note link), so a remount during
 * in-app navigation cannot lose it. The params leave the URL when the dialog closes.
 */
function useReceiveDeepLink() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [manualOpen, setManualOpen] = React.useState(false)
  const linkOpen = searchParams.get('receive') === '1'
  const receiveQuantity = linkOpen ? (searchParams.get('quantity') ?? undefined) : undefined
  const returnCreditNoteId = linkOpen ? (searchParams.get('creditNote') ?? undefined) : undefined

  const setReceiveOpen = React.useCallback(
    (open: boolean) => {
      setManualOpen(open)
      if (open) return
      setSearchParams(
        (prev) => {
          if (!prev.has('receive') && !prev.has('quantity')) return prev
          const next = new URLSearchParams(prev)
          next.delete('receive')
          next.delete('quantity')
          next.delete('creditNote')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  return { receiveOpen: linkOpen || manualOpen, setReceiveOpen, receiveQuantity, returnCreditNoteId }
}

function useInventoryLedgerData(itemId: string) {
  const [searchParams] = useSearchParams()
  const sku = searchParams.get('sku') ?? undefined
  const movementId = searchParams.get('movement') ?? undefined
  const { data: detailItem, isLoading: isDetailLoading, error: detailError } = useInventoryItem(itemId)
  const { data: fetchedListItem, isLoading: isListItemLoading } = useInventoryItemBySku(sku, itemId)
  const history = useInventoryHistory(itemId, movementId)
  return {
    movementId,
    detailItem,
    detailError,
    item: detailItem ?? fetchedListItem ?? null,
    history,
    isItemLoading: isDetailLoading || isListItemLoading,
  }
}

// Cmd+K parity: "Umlagern" and "Etikett drucken" for the open article, without a checked list row.
function useArticlePaletteEntries(hasItem: boolean, canMove: boolean, onMove: () => void, onPrintLabel: () => void) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    if (!hasItem) return
    const move = {
      id: ENTITY_ACTION_IDS.inventoryItemMove,
      label: t('moveStock.action'),
      description: t('moveStock.paletteDescription'),
      onSelect: onMove,
    }
    const print = {
      id: ENTITY_ACTION_IDS.inventoryItemPrintLabel,
      label: t('labels.print'),
      description: t('labels.paletteDescription'),
      onSelect: onPrintLabel,
    }
    publishSelectionPaletteSection({ heading: t('bulk.heading'), items: canMove ? [move, print] : [print] })
    return () => publishSelectionPaletteSection(null)
  }, [hasItem, canMove, onMove, onPrintLabel, t])
}

function useLabelRequest() {
  const [request, setRequest] = React.useState<PartLabelRequest | null>(null)
  const openFromArticle = React.useCallback(() => setRequest({}), [])
  const close = React.useCallback(() => setRequest(null), [])
  useActionParamOpen(ENTITY_ACTION_IDS.inventoryItemPrintLabel, openFromArticle)
  return { request, open: setRequest, openFromArticle, close }
}

function InventoryLocationCards({
  item,
  detailItem,
  canMove,
  canRequest,
  moveOpen,
  onMoveOpenChange,
}: {
  item: LedgerItem | null
  detailItem: ReturnType<typeof useInventoryItem>['data']
  canMove: boolean
  canRequest: boolean
  moveOpen: boolean
  onMoveOpenChange: (open: boolean) => void
}) {
  if (!item) return null
  return (
    <>
      <InventoryStockByLocationCard item={item} canMove={canMove} />
      <InventoryOtherSitesCard item={item} canRequest={canRequest} />
      {detailItem ? <InventoryMovementHistoryCard item={detailItem} /> : null}
      {canMove && moveOpen ? (
        <MoveInventoryStockDialog item={item} open onOpenChange={onMoveOpenChange} onDone={() => onMoveOpenChange(false)} />
      ) : null}
    </>
  )
}

function ArticleLifecycleRow({ canManage, item, listPath }: { canManage: boolean; item: LedgerItem | null; listPath: string }) {
  return canManage && item ? <InventoryLifecycleActions item={item} listPath={listPath} /> : null
}

function ArticleLabelDialog({ item, request, onClose }: { item: LedgerItem | null; request: PartLabelRequest | null; onClose: () => void }) {
  return item && request ? <PartLabelDialog item={item} request={request} onClose={onClose} /> : null
}

export default function InventoryLedgerPage() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const { itemId = '' } = useParams<{ itemId: string }>()
  const listReturnTo = resolveInventoryListReturn(useLocation().state)
  const access = useAccess()
  const canManage = canManageInventoryItems(access)
  const canMove = canMoveStock(access)
  const [moveOpen, setMoveOpen] = React.useState(false)
  const { receiveOpen, setReceiveOpen, receiveQuantity, returnCreditNoteId } = useReceiveDeepLink()
  const [adjustOpen, setAdjustOpen] = React.useState(false)
  useActionParamOpen(ENTITY_ACTION_IDS.inventoryItemReceive, () => setReceiveOpen(true))
  useActionParamOpen(ENTITY_ACTION_IDS.inventoryItemAdjust, () => setAdjustOpen(true))
  const [editOpen, setEditOpen] = React.useState(false)
  const { movementId, detailItem, detailError, item, history, isItemLoading } =
    useInventoryLedgerData(itemId)

  const openMove = React.useCallback(() => setMoveOpen(true), [])
  const label = useLabelRequest()
  useArticlePaletteEntries(Boolean(item), canMove, openMove, label.openFromArticle)

  if (!isItemLoading && getErrorStatus(detailError) === 404) {
    return <InventoryItemNotFound />
  }

  return (
    <div className="space-y-6">
      <motion.div
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.25 } }}
      >
        <Button variant="ghost" size="sm" className="self-start max-sm:min-h-11" asChild>
          <Link to={listReturnTo}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('ledger.backToInventory')}
          </Link>
        </Button>
        <InventoryLedgerHeaderActions
          canManage={canManage}
          canMove={canMove}
          item={item}
          detailReady={Boolean(detailItem)}
          onReceive={() => setReceiveOpen(true)}
          onAdjust={() => setAdjustOpen(true)}
          onMove={() => setMoveOpen(true)}
          onEdit={() => setEditOpen(true)}
          onPrintLabel={label.openFromArticle}
        />
      </motion.div>

      <ArticleLifecycleRow canManage={canManage} item={item} listPath={listReturnTo} />

      <InventoryLocationCards
        item={item}
        detailItem={detailItem}
        canMove={canMove}
        canRequest={canCreateStockTransfer(access)}
        moveOpen={moveOpen}
        onMoveOpenChange={setMoveOpen}
      />

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-stretch">
        <div className="lg:col-span-5">
          <InventoryItemInfoColumn item={item} isItemLoading={isItemLoading} />
        </div>

        <div className="lg:col-span-5">
          <motion.div
            className="h-full"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.3, delay: 0.35 } }}
          >
            <InventoryLedgerCard
              itemId={itemId}
              canManage={canManage}
              showCost={can(access, 'stock.cost.read')}
              transactions={history.data}
              isLoading={history.isLoading}
              error={history.error}
              hasNextPage={history.hasNextPage}
              isFetchingNextPage={history.isFetchingNextPage}
              loadMoreFailed={history.isFetchNextPageError}
              onLoadMore={() => void history.fetchNextPage()}
              highlightTransactionId={movementId}
            />
          </motion.div>
        </div>
      </div>

      <InventoryLedgerDialogs
        itemId={itemId}
        item={item}
        detailItem={detailItem}
        canManage={canManage}
        receiveOpen={receiveOpen}
        receiveQuantity={receiveQuantity}
        returnCreditNoteId={returnCreditNoteId}
        onReceiveOpenChange={setReceiveOpen}
        adjustOpen={adjustOpen}
        onAdjustOpenChange={setAdjustOpen}
        editOpen={editOpen}
        onEditOpenChange={setEditOpen}
        onPrintLabel={label.open}
      />
      <ArticleLabelDialog item={item} request={label.request} onClose={label.close} />
    </div>
  )
}
