import { ArrowRightLeft, CalendarPlus, CalendarSearch, CircleDot, ClipboardList, FileText, Package, PackageSearch, ReceiptText, Truck, Wrench } from 'lucide-react'
import { canAny, type Access } from '@/access/access'
import { canCreatePurchaseOrder, canCreateSalesOrder, canCreateStockTransfer, canCreateTyreSet, canCreateWorkshopEntry, canEditInventoryItems } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { buildNewEstimateHref } from '@/features/workshop/new-estimate-prefill'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { i18n } from '@/lib/i18n'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import type { QuickActionSection } from './global-search-quick-actions'
import { buildWorkshopIntakePrefillHref, type WorkshopIntakePrefill } from './workshop-intake-prefill'

/** Action id the planner page opens its create sheet for (`?action=create`). */
/** Action id the inventory page opens its create-item dialog for (`?action=inventoryItem.create`). */
export const INVENTORY_ITEM_CREATE_DIALOG_ACTION_ID = 'inventoryItem.create'

export const PLANNER_CREATE_DIALOG_ACTION_IDS = ['create', 'appointment.create'] as const

/** The create entries of Cmd+K and of the phone "Create" button: one list, gated by permission. */
export function getGlobalSearchQuickActionSections(
  intakePrefill?: WorkshopIntakePrefill | null,
  access?: Access | null,
): QuickActionSection[] {
  const createKeywords = i18n.t('nav:globalSearch.quickActions.createKeywords')
  const createItems = [
    {
      href: buildWorkshopIntakePrefillHref(intakePrefill ?? {}),
      icon: Wrench,
      label: i18n.t('nav:globalSearch.quickActions.createWorkOrder.label'),
      description: i18n.t('nav:globalSearch.quickActions.createWorkOrder.description'),
      isAllowed: canCreateWorkshopEntry,
    },
    {
      href: buildNewEstimateHref({ customerId: intakePrefill?.customerId, vehicleId: intakePrefill?.vehicleId }),
      icon: FileText,
      label: i18n.t('nav:globalSearch.quickActions.createEstimate.label'),
      description: i18n.t('nav:globalSearch.quickActions.createEstimate.description'),
      isAllowed: canManageWorkshopEstimates,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.workshopPlanner, PLANNER_CREATE_DIALOG_ACTION_IDS[0]),
      icon: CalendarPlus,
      label: i18n.t('nav:globalSearch.quickActions.createAppointment.label'),
      description: i18n.t('nav:globalSearch.quickActions.createAppointment.description'),
      isAllowed: canCreateWorkshopEntry,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.workshopCapacity, 'find-slot', 'hours=3'),
      icon: CalendarSearch,
      label: i18n.t('nav:globalSearch.quickActions.findFreeSlot.label'),
      description: i18n.t('nav:globalSearch.quickActions.findFreeSlot.description'),
      isAllowed: canCreateWorkshopEntry,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.tyreStorage, ENTITY_ACTION_IDS.tyreSetCreate),
      icon: CircleDot,
      label: i18n.t('nav:globalSearch.quickActions.createTyreSet.label'),
      description: i18n.t('nav:globalSearch.quickActions.createTyreSet.description'),
      isAllowed: canCreateTyreSet,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.inventory, INVENTORY_ITEM_CREATE_DIALOG_ACTION_ID),
      icon: Package,
      label: i18n.t('nav:globalSearch.quickActions.createInventoryItem.label'),
      description: i18n.t('nav:globalSearch.quickActions.createInventoryItem.description'),
      isAllowed: canEditInventoryItems,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.stockTransfers, ENTITY_ACTION_IDS.stockTransferCreate),
      icon: ArrowRightLeft,
      label: i18n.t('nav:globalSearch.quickActions.createStockTransfer.label'),
      description: i18n.t('nav:globalSearch.quickActions.createStockTransfer.description'),
      isAllowed: canCreateStockTransfer,
    },
    {
      href: '/sales-orders/new',
      icon: ClipboardList,
      label: i18n.t('nav:globalSearch.quickActions.createSalesOrder.label'),
      description: i18n.t('nav:globalSearch.quickActions.createSalesOrder.description'),
      isAllowed: canCreateSalesOrder,
    },
    {
      href: '/purchase-orders/new',
      icon: Truck,
      label: i18n.t('nav:globalSearch.quickActions.createPurchaseOrder.label'),
      description: i18n.t('nav:globalSearch.quickActions.createPurchaseOrder.description'),
      isAllowed: canCreatePurchaseOrder,
    },
    {
      href: APP_ROUTE_PATHS.purchaseOrderShortages,
      icon: PackageSearch,
      label: i18n.t('nav:globalSearch.quickActions.orderShortages.label'),
      description: i18n.t('nav:globalSearch.quickActions.orderShortages.description'),
      isAllowed: (access?: Access | null) => Boolean(access && canAny(access, ['parts.requisition.purchase'])),
    },
    {
      href: '/purchase-bills/new',
      icon: ReceiptText,
      label: i18n.t('nav:globalSearch.quickActions.createPurchaseBill.label'),
      description: i18n.t('nav:globalSearch.quickActions.createPurchaseBill.description'),
    },
  ]
    .filter((item) => item.isAllowed?.(access) ?? true)
    .map((item) => ({ ...item, keywords: createKeywords }))

  return [
    {
      heading: i18n.t('nav:globalSearch.quickActions.create'),
      items: createItems,
    },
  ]
}
