import { ArrowRightLeft, CalendarPlus, CalendarSearch, CircleDot, ClipboardList, FileText, Car, ListTodo, Package, PackageCheck, PackageSearch, PackagePlus, PhoneCall, ReceiptText, Truck, UserPlus, Wrench } from 'lucide-react'
import { canAny, type Access } from '@/access/access'
import { canCreateCustomer, canCreateStaffTask, canCreatePurchaseBill, canCreatePurchaseOrder, canReceiveWithoutOrder, canReceivePurchaseOrder, canCreateSalesOrder, canCreateStockTransfer, canCreateTyreSet, canCreateVehicle, canCreateWorkshopEntry, canEditInventoryItems, canCreateVehiclePurchase } from '@/features/actions/action-role-predicates'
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
  currentPath: string = APP_ROUTE_PATHS.dashboard,
  currentSearch = '',
): QuickActionSection[] {
  const createKeywords = i18n.t('nav:globalSearch.quickActions.createKeywords')
  const createItems = [
    {
      href: buildWorkshopIntakePrefillHref(intakePrefill ?? {}),
      icon: Wrench,
      label: i18n.t('nav:globalSearch.quickActions.createWorkOrder.label'),
      description: i18n.t('nav:globalSearch.quickActions.createWorkOrder.description'),
      keywords: createKeywords,
      isAllowed: canCreateWorkshopEntry,
    },
    {
      href: buildNewEstimateHref({ customerId: intakePrefill?.customerId, vehicleId: intakePrefill?.vehicleId }),
      icon: FileText,
      label: i18n.t('nav:globalSearch.quickActions.createEstimate.label'),
      description: i18n.t('nav:globalSearch.quickActions.createEstimate.description'),
      keywords: createKeywords,
      isAllowed: canManageWorkshopEstimates,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.workshopPlanner, PLANNER_CREATE_DIALOG_ACTION_IDS[0]),
      icon: CalendarPlus,
      label: i18n.t('nav:globalSearch.quickActions.createAppointment.label'),
      description: i18n.t('nav:globalSearch.quickActions.createAppointment.description'),
      keywords: createKeywords,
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
      keywords: createKeywords,
      isAllowed: canCreateTyreSet,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.inventory, INVENTORY_ITEM_CREATE_DIALOG_ACTION_ID),
      icon: Package,
      label: i18n.t('nav:globalSearch.quickActions.createInventoryItem.label'),
      description: i18n.t('nav:globalSearch.quickActions.createInventoryItem.description'),
      keywords: createKeywords,
      isAllowed: canEditInventoryItems,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.stockTransfers, ENTITY_ACTION_IDS.stockTransferCreate),
      icon: ArrowRightLeft,
      label: i18n.t('nav:globalSearch.quickActions.createStockTransfer.label'),
      description: i18n.t('nav:globalSearch.quickActions.createStockTransfer.description'),
      keywords: createKeywords,
      isAllowed: canCreateStockTransfer,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.customers, ENTITY_ACTION_IDS.customerCreate),
      icon: UserPlus,
      label: i18n.t('nav:globalSearch.quickActions.createCustomer.label'),
      description: i18n.t('nav:globalSearch.quickActions.createCustomer.description'),
      keywords: createKeywords,
      isAllowed: canCreateCustomer,
    },
    {
      href: buildActionDialogHref(APP_ROUTE_PATHS.vehicles, ENTITY_ACTION_IDS.vehicleCreate),
      icon: Car,
      label: i18n.t('nav:globalSearch.quickActions.createVehicle.label'),
      description: i18n.t('nav:globalSearch.quickActions.createVehicle.description'),
      keywords: createKeywords,
      isAllowed: canCreateVehicle,
    },
    {
      href: APP_ROUTE_PATHS.vehicleStockPurchaseNew,
      icon: Car,
      label: i18n.t('nav:globalSearch.quickActions.buyVehicle.label'),
      description: i18n.t('nav:globalSearch.quickActions.buyVehicle.description'),
      keywords: i18n.t('nav:globalSearch.quickActions.buyVehicle.keywords'),
      isAllowed: canCreateVehiclePurchase,
    },
    {
      href: '/sales-orders/new',
      icon: ClipboardList,
      label: i18n.t('nav:globalSearch.quickActions.createSalesOrder.label'),
      description: i18n.t('nav:globalSearch.quickActions.createSalesOrder.description'),
      keywords: createKeywords,
      isAllowed: canCreateSalesOrder,
    },
    {
      href: '/sales-orders/new?quote=1',
      icon: FileText,
      label: i18n.t('nav:globalSearch.quickActions.createSalesQuote.label'),
      description: i18n.t('nav:globalSearch.quickActions.createSalesQuote.description'),
      keywords: createKeywords,
      isAllowed: canCreateSalesOrder,
    },
    {
      href: '/purchase-orders/new',
      icon: Truck,
      label: i18n.t('nav:globalSearch.quickActions.createPurchaseOrder.label'),
      description: i18n.t('nav:globalSearch.quickActions.createPurchaseOrder.description'),
      keywords: createKeywords,
      isAllowed: canCreatePurchaseOrder,
    },
    {
      href: APP_ROUTE_PATHS.purchaseOrderWithoutOrder,
      icon: PackagePlus,
      label: i18n.t('nav:globalSearch.quickActions.receiveWithoutOrder.label'),
      description: i18n.t('nav:globalSearch.quickActions.receiveWithoutOrder.description'),
      keywords: createKeywords,
      isAllowed: canReceiveWithoutOrder,
    },
    {
      href: APP_ROUTE_PATHS.purchaseOrderDelivery,
      icon: PackageCheck,
      label: i18n.t('nav:globalSearch.quickActions.receiveDelivery.label'),
      description: i18n.t('nav:globalSearch.quickActions.receiveDelivery.description'),
      keywords: createKeywords,
      isAllowed: canReceivePurchaseOrder,
    },
    {
      href: APP_ROUTE_PATHS.purchaseOrderShortages,
      icon: PackageSearch,
      label: i18n.t('nav:globalSearch.quickActions.orderShortages.label'),
      description: i18n.t('nav:globalSearch.quickActions.orderShortages.description'),
      keywords: i18n.t('nav:navKeywords.partsDemand'),
      isAllowed: (access?: Access | null) => Boolean(access && canAny(access, ['parts.requisition.purchase'])),
    },
    {
      href: `${APP_ROUTE_PATHS.purchaseOrderShortages}?tab=refill`,
      icon: PackagePlus,
      label: i18n.t('nav:globalSearch.quickActions.refillStock.label'),
      description: i18n.t('nav:globalSearch.quickActions.refillStock.description'),
      keywords: i18n.t('nav:globalSearch.quickActions.refillStock.keywords'),
      isAllowed: (access?: Access | null) => Boolean(access && canAny(access, ['parts.requisition.purchase'])),
    },
    {
      href: '/purchase-bills/new',
      icon: ReceiptText,
      label: i18n.t('nav:globalSearch.quickActions.createPurchaseBill.label'),
      description: i18n.t('nav:globalSearch.quickActions.createPurchaseBill.description'),
      keywords: createKeywords,
      isAllowed: canCreatePurchaseBill,
    },
    // AUT-4521: the dialog opens on the current page, so the record shown there is linked already.
    {
      href: buildActionDialogHref(currentPath, ENTITY_ACTION_IDS.taskCallback, currentSearch),
      icon: PhoneCall,
      label: i18n.t('nav:globalSearch.quickActions.createCallback.label'),
      description: i18n.t('nav:globalSearch.quickActions.createCallback.description'),
      keywords: i18n.t('nav:globalSearch.quickActions.createCallback.keywords'),
      isAllowed: canCreateStaffTask,
    },
    {
      href: buildActionDialogHref(currentPath, ENTITY_ACTION_IDS.taskCreate, currentSearch),
      icon: ListTodo,
      label: i18n.t('nav:globalSearch.quickActions.createTask.label'),
      description: i18n.t('nav:globalSearch.quickActions.createTask.description'),
      keywords: i18n.t('nav:globalSearch.quickActions.createTask.keywords'),
      isAllowed: canCreateStaffTask,
    },
  ].filter((item) => item.isAllowed?.(access) ?? true)

  return [
    {
      heading: i18n.t('nav:globalSearch.quickActions.create'),
      items: createItems,
    },
  ]
}
