import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { useDeletePOItem, useDeletePurchaseOrder, useMarkPOSent } from '@/api/purchase-orders'
import { useUndoReplacement } from '@/api/purchase-replacements'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  openPurchaseOrderDialogParam,
  purchaseOrderReplacePartActionId,
  runPurchaseOrderDetailMarkSent,
  type PurchaseOrderActionContext,
  type PurchaseOrderDetailActionRecord,
} from '@/features/actions/purchasing-vendor-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { usePurchaseOrderPdfView } from '@/pages/purchase-orders/purchase-order-pdf-view'

/** Run context of the purchase order palette actions: mark sent, open dialogs, view the PDF, delete order and lines. */
export function usePurchaseOrderPaletteRunContext(tFinance: TFunction<'finance'>): PurchaseOrderActionContext {
  const navigate = useNavigate()
  const location = useLocation()
  const markAsSent = useMarkPOSent()
  const deletePurchaseOrder = useDeletePurchaseOrder()
  const deletePOItem = useDeletePOItem()
  const undoReplacement = useUndoReplacement()
  const onViewPdf = usePurchaseOrderPdfView()
  return {
    navigate,
    onMarkAsSent: (po: PurchaseOrderDetailActionRecord) => {
      if (runPurchaseOrderDetailMarkSent(po.id)) return
      toast.promise(markAsSent.mutateAsync(po.id), {
        loading: tFinance('purchaseOrders.detail.toast.markingSent'),
        success: tFinance('purchaseOrders.detail.toast.markedSent'),
        error: tFinance('purchaseOrders.detail.toast.markSentFailed'),
      })
    },
    onSend: (po: PurchaseOrderDetailActionRecord) => {
      openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderSend, location.pathname)
    },
    onCancel: (po: PurchaseOrderDetailActionRecord) => {
      openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderCancel, location.pathname)
    },
    onReceive: (po: PurchaseOrderDetailActionRecord) => {
      openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderReceive, location.pathname)
    },
    onReverseReceipt: (po: PurchaseOrderDetailActionRecord) => {
      openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderReverseReceipt, location.pathname)
    },
    onCorrectReceipt: (po: PurchaseOrderDetailActionRecord) => {
      openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderCorrectReceipt, location.pathname)
    },
    onViewPdf,
    onQuickAdd: (po: PurchaseOrderDetailActionRecord) => {
      openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderQuickAdd, location.pathname)
    },
    onEdit: (po: PurchaseOrderDetailActionRecord) => {
      openPurchaseOrderDialogParam(navigate, po.id, ENTITY_ACTION_IDS.purchaseOrderEdit, location.pathname)
    },
    onDeleteOrder: async (orderId: string) => {
      try {
        await deletePurchaseOrder.mutateAsync(orderId)
        toast.success(tFinance('purchaseOrders.list.deleted'))
        if (location.pathname !== APP_ROUTE_PATHS.purchaseOrders) {
          navigate(APP_ROUTE_PATHS.purchaseOrders)
        }
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, tFinance('purchaseOrders.list.deleteFailed')))
      }
    },
    onReplacePart: (orderId: string, itemId: string) => {
      openPurchaseOrderDialogParam(navigate, orderId, purchaseOrderReplacePartActionId(itemId), location.pathname)
    },
    onUndoReplacement: async (orderId: string, replacementId: string) => {
      try {
        await undoReplacement.mutateAsync({ orderId, replacementId })
        toast.success(tFinance('purchaseOrders.replacement.undone'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, tFinance('purchaseOrders.replacement.undoFailed')))
      }
    },
    onDeleteItem: async (orderId: string, itemId: string) => {
      try {
        await deletePOItem.mutateAsync({ orderId, itemId })
        toast.success(tFinance('purchaseOrders.detail.toast.itemDeleted'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, tFinance('purchaseOrders.detail.toast.deleteItemFailed')))
      }
    },
  }
}
