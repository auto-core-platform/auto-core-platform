import type { LucideIcon } from 'lucide-react'
import {
  ArrowLeftRight,
  Banknote,
  BadgeCheck,
  Stamp,
  Bot,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarRange,
  Car,
  CarFront,
  Calculator,
  ChartBar,
  ChartColumn,
  CircleDot,
  ClipboardCheck,
  ClipboardList,
  FileClock,
  FileSpreadsheet,
  HandCoins,
  FileSignature,
  FileText,
  Files,
  Gauge,
  Landmark,
  Layers,
  MailWarning,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  LogIn,
  Package,
  PackageCheck,
  PackageMinus,
  PackageSearch,
  ReceiptEuro,
  ReceiptText,
  UserRoundX,
  Scale,
  ScanLine,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Store,
  Truck,
  TriangleAlert,
  UserRound,
  Users,
  Wallet,
  TrendingUp,
  WalletCards,
  Wrench,
} from 'lucide-react'
import { can, canAny, type Access, type PermissionId } from '@/access/access'
import type { EffectiveCapabilities } from '@/api/auth-session'
import { hasInspectionDueList } from '@/lib/i18n/inspection-wording'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canOpenHr, getHrLandingPath } from '@/lib/hr-tabs'
import { isAgentSupervisionEnabled } from '@/lib/runtime-flags'
import type nav from '../../../../../locales/de/nav.json'

type NavModuleLabelKey = `modules.${keyof typeof nav.modules}`
type NavGroupLabelKey = `groups.${keyof typeof nav.groups}`

export type NavAccessContext = {
  platformRole: string | null
  /** Only for the few decisions the API still takes from the legacy role (`access/legacy-roles`). */
  tenantRole?: string | null
  access: Access
  capabilities?: EffectiveCapabilities | null
  bankReconciliationEnabled?: boolean
  dunningEnabled?: boolean
  counterCollectiveBillingEnabled?: boolean
  onlineBookingEnabled?: boolean
}

export type NavItem = {
  id: string
  labelKey: NavModuleLabelKey
  to: string
  /** Replaces `to` when the target depends on what the member may see. */
  resolveTo?: (context: NavAccessContext) => string
  icon: LucideIcon
  isVisible: (context: NavAccessContext) => boolean
  isActive: (pathname: string, search: string) => boolean
}

export type NavGroup = {
  id: string
  labelKey: NavGroupLabelKey
  items: NavItem[]
}

function alwaysVisible() {
  return true
}

function hasPermission(context: NavAccessContext, permission: PermissionId) {
  return can(context.access, permission)
}

/** The accounting export lives in a sub-tab of the finance settings; the link opens it directly. */
const ACCOUNTING_EXPORT_SETTINGS_PATH = '/settings/finance?subtab=accounting-export'

export const ACCOUNTING_EXPORT_PERMISSIONS: readonly PermissionId[] = [
  'accounting_export.read',
  'accounting_export.preview',
  'accounting_export.create',
  'accounting_export.download',
]

function isAccountingExportSettings(pathname: string, search: string) {
  return pathname.startsWith('/settings/finance') && new URLSearchParams(search).get('subtab') === 'accounting-export'
}

function prefixMatch(prefix: string) {
  return (pathname: string) => pathname.startsWith(prefix)
}

/**
 * The sidebar's navigation. Every entry the former flat list had is here with the same visibility
 * and active rules; the groups only change how they are shown. Every icon is unique across the
 * navigation, so the icon-only sidebar stays readable.
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'overview',
    labelKey: 'groups.overview',
    items: [
      {
        id: 'dashboard',
        labelKey: 'modules.dashboard',
        to: APP_ROUTE_PATHS.dashboard,
        icon: LayoutDashboard,
        isVisible: alwaysVisible,
        isActive: (pathname) => pathname === '/' || pathname.startsWith('/dashboard'),
      },
      {
        id: 'agent-supervision',
        labelKey: 'modules.agentSupervision',
        to: APP_ROUTE_PATHS.agentSupervision,
        icon: Bot,
        isVisible: (context) =>
          isAgentSupervisionEnabled() && hasPermission(context, 'agent.supervision.read'),
        isActive: prefixMatch('/agent/supervision'),
      },
    ],
  },
  {
    id: 'sales',
    labelKey: 'groups.sales',
    items: [
      {
        id: 'customers',
        labelKey: 'modules.customers',
        to: '/customers',
        icon: UserRound,
        isVisible: alwaysVisible,
        isActive: prefixMatch('/customers'),
      },
      {
        id: 'sales-orders',
        labelKey: 'modules.salesOrders',
        to: '/sales-orders',
        icon: ClipboardList,
        isVisible: alwaysVisible,
        isActive: prefixMatch('/sales-orders'),
      },
      {
        id: 'sales-invoices',
        labelKey: 'modules.salesInvoices',
        to: APP_ROUTE_PATHS.salesInvoices,
        icon: FileText,
        isVisible: alwaysVisible,
        isActive: prefixMatch('/sales/invoices'),
      },
    ],
  },
  {
    id: 'workshop',
    labelKey: 'groups.workshop',
    items: [
      {
        id: 'workshop-intake',
        labelKey: 'modules.workshopIntake',
        to: APP_ROUTE_PATHS.workshopIntake,
        icon: LogIn,
        isVisible: alwaysVisible,
        isActive: prefixMatch('/workshop/intake'),
      },
      {
        id: 'workshop-orders',
        labelKey: 'modules.workshopOrders',
        to: '/workshop/orders',
        icon: Wrench,
        isVisible: alwaysVisible,
        isActive: prefixMatch('/workshop/orders'),
      },
      {
        id: 'workshop-estimates',
        labelKey: 'modules.workshopEstimates',
        to: APP_ROUTE_PATHS.workshopEstimates,
        icon: FileSignature,
        isVisible: (context) => hasPermission(context, 'workshop.estimate.read'),
        isActive: prefixMatch('/workshop/estimates'),
      },
      {
        id: 'warranty-claims',
        labelKey: 'modules.warrantyClaims',
        to: APP_ROUTE_PATHS.workshopWarrantyClaims,
        icon: Stamp,
        isVisible: (context) => hasPermission(context, 'warranty_claim.read'),
        isActive: prefixMatch('/workshop/warranty-claims'),
      },
      {
        id: 'workshop-board',
        labelKey: 'modules.workshopBoard',
        to: '/workshop/board',
        icon: LayoutGrid,
        isVisible: (context) => hasPermission(context, 'workshop.board.read'),
        isActive: prefixMatch('/workshop/board'),
      },
      {
        id: 'workshop-planner',
        labelKey: 'modules.workshopPlanner',
        to: '/workshop/planner',
        icon: Calendar,
        isVisible: (context) => hasPermission(context, 'workshop.planner.read'),
        isActive: prefixMatch('/workshop/planner'),
      },
      {
        id: 'workshop-capacity',
        labelKey: 'modules.workshopCapacity',
        to: '/workshop/capacity',
        icon: CalendarRange,
        isVisible: (context) => hasPermission(context, 'workshop.capacity.read'),
        isActive: prefixMatch('/workshop/capacity'),
      },
      {
        id: 'workshop-booking-requests',
        labelKey: 'modules.workshopBookingRequests',
        to: APP_ROUTE_PATHS.workshopBookingRequests,
        icon: CalendarCheck,
        isVisible: (context) =>
          context.onlineBookingEnabled === true && hasPermission(context, 'online_booking.request.read'),
        isActive: prefixMatch('/workshop/booking-requests'),
      },
      {
        id: 'workshop-loaner-vehicles',
        labelKey: 'modules.workshopLoanerVehicles',
        to: APP_ROUTE_PATHS.workshopLoanerVehicles,
        icon: CarFront,
        isVisible: (context) => hasPermission(context, 'loaner.vehicle.read'),
        isActive: prefixMatch('/workshop/loaner-vehicles'),
      },
      {
        id: 'tyre-storage',
        labelKey: 'modules.tyreStorage',
        to: APP_ROUTE_PATHS.tyreStorage,
        icon: CircleDot,
        isVisible: (context) => hasPermission(context, 'tyre.set.read'),
        isActive: prefixMatch('/workshop/tyre-storage'),
      },
      {
        id: 'workshop-kpi-reports',
        labelKey: 'modules.workshopKpiReports',
        to: APP_ROUTE_PATHS.workshopKpiReports,
        icon: Gauge,
        isVisible: (context) => hasPermission(context, 'report.workshop_kpi.read'),
        isActive: prefixMatch('/workshop/reports'),
      },
    ],
  },
  {
    id: 'vehicles',
    labelKey: 'groups.vehicles',
    items: [
      {
        id: 'vehicles',
        labelKey: 'modules.vehicles',
        to: APP_ROUTE_PATHS.vehicles,
        icon: Car,
        isVisible: (context) => hasPermission(context, 'vehicle.read'),
        isActive: (pathname) =>
          pathname.startsWith('/vehicles') &&
          !pathname.startsWith('/vehicles/stock') &&
          !pathname.startsWith('/vehicles/pickerl-due') &&
          !pathname.startsWith('/vehicles/gewaehrleistung-due') &&
          !pathname.startsWith('/vehicles/open-campaigns') &&
          !pathname.startsWith('/vehicles/old-payers'),
      },
      {
        id: 'pickerl-due',
        labelKey: 'modules.pickerlDue',
        to: APP_ROUTE_PATHS.vehiclePickerlDue,
        icon: BadgeCheck,
        isVisible: (context) =>
          hasInspectionDueList(context.capabilities) && hasPermission(context, 'vehicle.pickerl.read'),
        isActive: prefixMatch('/vehicles/pickerl-due'),
      },
      {
        id: 'gewaehrleistung-due',
        labelKey: 'modules.gewaehrleistungDue',
        to: APP_ROUTE_PATHS.vehicleGewaehrleistungDue,
        icon: ShieldCheck,
        isVisible: (context) => hasPermission(context, 'vehicle_stock.gewaehrleistung.read'),
        isActive: prefixMatch('/vehicles/gewaehrleistung-due'),
      },
      {
        id: 'open-campaigns',
        labelKey: 'modules.openCampaigns',
        to: APP_ROUTE_PATHS.vehicleOpenCampaigns,
        icon: TriangleAlert,
        isVisible: (context) => hasPermission(context, 'vehicle.notice.plan'),
        isActive: prefixMatch('/vehicles/open-campaigns'),
      },
      {
        id: 'old-payers',
        labelKey: 'modules.oldPayers',
        to: APP_ROUTE_PATHS.vehicleOldPayers,
        icon: UserRoundX,
        isVisible: (context) => hasPermission(context, 'vehicle.party.manage'),
        isActive: prefixMatch('/vehicles/old-payers'),
      },
      {
        id: 'vehicle-stock',
        labelKey: 'modules.vehicleStock',
        to: APP_ROUTE_PATHS.vehicleStock,
        icon: Store,
        isVisible: (context) => hasPermission(context, 'vehicle_stock.read'),
        isActive: (pathname) =>
          (pathname.startsWith('/vehicle-stock') &&
            !pathname.startsWith('/vehicle-stock/reports') &&
            !pathname.startsWith(APP_ROUTE_PATHS.vehicleStockArrival) &&
            !pathname.startsWith(APP_ROUTE_PATHS.vehicleStockTransportDamages) &&
            !pathname.startsWith('/vehicle-stock/orders')) ||
          pathname.startsWith('/vehicles/stock'),
      },
      {
        id: 'vehicle-orders',
        labelKey: 'modules.vehicleOrders',
        to: APP_ROUTE_PATHS.vehicleOrders,
        icon: CalendarClock,
        isVisible: (context) => hasPermission(context, 'vehicle_order.read'),
        isActive: prefixMatch('/vehicle-stock/orders'),
      },
      {
        id: 'vehicle-arrival',
        labelKey: 'modules.vehicleArrival',
        to: APP_ROUTE_PATHS.vehicleStockArrival,
        icon: ScanLine,
        isVisible: (context) => hasPermission(context, 'vehicle_stock.update'),
        isActive: prefixMatch(APP_ROUTE_PATHS.vehicleStockArrival),
      },
      {
        id: 'transport-damages',
        labelKey: 'modules.transportDamages',
        to: APP_ROUTE_PATHS.vehicleStockTransportDamages,
        icon: ShieldAlert,
        isVisible: (context) => hasPermission(context, 'vehicle_stock.read'),
        isActive: prefixMatch(APP_ROUTE_PATHS.vehicleStockTransportDamages),
      },
      {
        id: 'vehicle-stock-reports',
        labelKey: 'modules.vehicleStockReports',
        to: APP_ROUTE_PATHS.vehicleStockReports,
        icon: ChartBar,
        isVisible: (context) => hasPermission(context, 'vehicle_stock.report.read'),
        isActive: prefixMatch('/vehicle-stock/reports'),
      },
    ],
  },
  {
    id: 'inventory-purchasing',
    labelKey: 'groups.inventoryPurchasing',
    items: [
      {
        id: 'inventory',
        labelKey: 'modules.inventory',
        to: APP_ROUTE_PATHS.inventory,
        icon: Package,
        isVisible: (context) => hasPermission(context, 'stock.read'),
        isActive: prefixMatch('/inventory'),
      },
      {
        id: 'inventory-value',
        labelKey: 'modules.inventoryValue',
        to: APP_ROUTE_PATHS.inventoryValue,
        icon: Calculator,
        isVisible: (context) => hasPermission(context, 'stock.valuation.read'),
        isActive: prefixMatch('/inventory-value'),
      },
      {
        id: 'inventory-counts',
        labelKey: 'modules.inventoryCounts',
        to: APP_ROUTE_PATHS.inventoryCounts,
        icon: ListChecks,
        isVisible: (context) => hasPermission(context, 'stock.count.read'),
        isActive: prefixMatch('/inventory-counts'),
      },
      {
        id: 'workshop-pick',
        labelKey: 'modules.workshopPick',
        to: APP_ROUTE_PATHS.workshopPickList,
        icon: PackageCheck,
        isVisible: (context) => hasPermission(context, 'workshop.order.read'),
        isActive: prefixMatch('/workshop/pick'),
      },
      {
        id: 'stock-transfers',
        labelKey: 'modules.stockTransfers',
        to: APP_ROUTE_PATHS.stockTransfers,
        icon: ArrowLeftRight,
        isVisible: (context) => hasPermission(context, 'stock.transfer.read'),
        isActive: prefixMatch('/stock-transfers'),
      },
      {
        id: 'vendors',
        labelKey: 'modules.vendors',
        to: APP_ROUTE_PATHS.vendors,
        icon: Truck,
        isVisible: (context) => hasPermission(context, 'vendor.read'),
        isActive: prefixMatch('/vendors'),
      },
      {
        id: 'purchase-orders',
        labelKey: 'modules.purchaseOrders',
        to: APP_ROUTE_PATHS.purchaseOrders,
        icon: ShoppingCart,
        isVisible: (context) => hasPermission(context, 'purchase.order.read'),
        // The shortage list has its own entry below.
        isActive: (pathname) =>
          pathname.startsWith('/purchase-orders') && !pathname.startsWith(APP_ROUTE_PATHS.purchaseOrderShortages),
      },
      {
        id: 'supplier-returns',
        labelKey: 'modules.supplierReturns',
        to: APP_ROUTE_PATHS.supplierReturns,
        icon: PackageMinus,
        isVisible: (context) => hasPermission(context, 'purchase.order.read'),
        isActive: prefixMatch(APP_ROUTE_PATHS.supplierReturns),
      },
      {
        id: 'parts-demand',
        labelKey: 'modules.partsDemand',
        to: APP_ROUTE_PATHS.purchaseOrderShortages,
        icon: PackageSearch,
        isVisible: (context) => hasPermission(context, 'parts.requisition.purchase'),
        isActive: prefixMatch(APP_ROUTE_PATHS.purchaseOrderShortages),
      },
      {
        id: 'purchase-bills',
        labelKey: 'modules.purchaseBills',
        to: APP_ROUTE_PATHS.purchaseBills,
        icon: ReceiptText,
        isVisible: (context) => hasPermission(context, 'purchase.invoice.read'),
        isActive: (pathname) => pathname.startsWith('/purchase-bills') || pathname.startsWith('/purchase-invoices'),
      },
    ],
  },
  {
    id: 'finance',
    labelKey: 'groups.finance',
    items: [
      {
        id: 'revenue',
        labelKey: 'modules.revenue',
        to: APP_ROUTE_PATHS.revenue,
        icon: TrendingUp,
        isVisible: (context) => hasPermission(context, 'finance.revenue_report.read'),
        isActive: prefixMatch('/finance/revenue'),
      },
      {
        id: 'gross-profit',
        labelKey: 'modules.grossProfit',
        to: APP_ROUTE_PATHS.grossProfit,
        icon: ChartColumn,
        isVisible: (context) => hasPermission(context, 'finance.gross_profit.read'),
        isActive: prefixMatch('/finance/gross-profit'),
      },
      {
        id: 'credit-notes',
        labelKey: 'modules.creditNotes',
        to: APP_ROUTE_PATHS.creditNotes,
        icon: ReceiptEuro,
        isVisible: (context) => hasPermission(context, 'credit_note.read'),
        isActive: prefixMatch('/finance/credit-notes'),
      },
      {
        id: 'accounting-export-readiness',
        labelKey: 'modules.accountingExportReadiness',
        to: APP_ROUTE_PATHS.accountingExportReadiness,
        icon: ClipboardCheck,
        isVisible: (context) => hasPermission(context, 'accounting_export.preview'),
        isActive: prefixMatch('/finance/accounting-export-readiness'),
      },
      {
        id: 'receivables',
        labelKey: 'modules.receivables',
        to: APP_ROUTE_PATHS.receivables,
        icon: HandCoins,
        isVisible: (context) => hasPermission(context, 'finance.receivables.read'),
        isActive: prefixMatch('/finance/receivables'),
      },
      {
        id: 'dunning',
        labelKey: 'modules.dunning',
        to: APP_ROUTE_PATHS.dunning,
        icon: MailWarning,
        isVisible: (context) => context.dunningEnabled === true && hasPermission(context, 'finance.dunning.run'),
        isActive: prefixMatch('/finance/dunning'),
      },
      {
        id: 'collective-invoices',
        labelKey: 'modules.collectiveInvoices',
        to: APP_ROUTE_PATHS.collectiveInvoices,
        icon: Files,
        isVisible: (context) =>
          context.counterCollectiveBillingEnabled === true && hasPermission(context, 'invoice.collective.issue'),
        isActive: prefixMatch('/finance/collective-invoices'),
      },
      {
        id: 'payment-journal',
        labelKey: 'modules.paymentJournal',
        to: APP_ROUTE_PATHS.paymentJournal,
        icon: WalletCards,
        isVisible: (context) => hasPermission(context, 'finance.receivables.read'),
        isActive: prefixMatch('/finance/payment-journal'),
      },
      {
        id: 'cash-book',
        labelKey: 'modules.cashBook',
        to: APP_ROUTE_PATHS.cashBook,
        icon: Banknote,
        isVisible: (context) => hasPermission(context, 'cash_register.transfer.record'),
        isActive: prefixMatch('/finance/cash-book'),
      },
      {
        id: 'recapitulative-statement',
        labelKey: 'modules.recapitulativeStatement',
        to: APP_ROUTE_PATHS.recapitulativeStatement,
        icon: ScrollText,
        isVisible: (context) => hasPermission(context, 'finance.receivables.read'),
        isActive: prefixMatch('/finance/recapitulative-statement'),
      },
      {
        id: 'payables',
        labelKey: 'modules.payables',
        to: APP_ROUTE_PATHS.payables,
        icon: Wallet,
        isVisible: (context) => hasPermission(context, 'purchase.invoice.read'),
        isActive: prefixMatch('/finance/payables'),
      },
      {
        id: 'legacy-open-items',
        labelKey: 'modules.legacyOpenItems',
        to: APP_ROUTE_PATHS.legacyOpenItems,
        icon: FileClock,
        isVisible: (context) => hasPermission(context, 'legacy_open_item.read'),
        isActive: prefixMatch('/finance/legacy-open-items'),
      },
      {
        id: 'bank-reconciliation',
        labelKey: 'modules.bankReconciliation',
        to: APP_ROUTE_PATHS.bankReconciliation,
        icon: Scale,
        isVisible: (context) =>
          context.bankReconciliationEnabled === true && hasPermission(context, 'bank_reconciliation.read'),
        isActive: prefixMatch('/finance/bank-reconciliation'),
      },
      {
        id: 'accounting-export-settings',
        labelKey: 'modules.accountingExportSettings',
        to: ACCOUNTING_EXPORT_SETTINGS_PATH,
        icon: FileSpreadsheet,
        isVisible: (context) => canAny(context.access, ACCOUNTING_EXPORT_PERMISSIONS),
        isActive: isAccountingExportSettings,
      },
      {
        id: 'revenue-groups',
        labelKey: 'modules.revenueGroups',
        to: '/settings/revenue-groups',
        icon: Layers,
        isVisible: alwaysVisible,
        isActive: prefixMatch('/settings/revenue-groups'),
      },
      {
        id: 'finance',
        labelKey: 'modules.finance',
        to: '/settings/finance',
        icon: Landmark,
        isVisible: alwaysVisible,
        isActive: (pathname, search) => pathname.startsWith('/settings/finance') && !isAccountingExportSettings(pathname, search),
      },
    ],
  },
  {
    id: 'administration',
    labelKey: 'groups.administration',
    items: [
      {
        id: 'hr',
        labelKey: 'modules.hr',
        to: APP_ROUTE_PATHS.hrEmployees,
        resolveTo: (context) => getHrLandingPath(context.access),
        icon: Users,
        isVisible: (context) => canOpenHr(context.access),
        isActive: prefixMatch('/hr'),
      },
      {
        id: 'settings',
        labelKey: 'modules.settings',
        to: APP_ROUTE_PATHS.settings,
        icon: Settings,
        isVisible: alwaysVisible,
        // The finance section has its own entry above, so Einstellungen is current on the overview and every other section.
        isActive: (pathname) =>
          pathname.startsWith('/settings') &&
          !pathname.startsWith('/settings/finance') &&
          !pathname.startsWith('/settings/revenue-groups'),
      },
      {
        id: 'platform-tenants',
        labelKey: 'modules.platformTenants',
        to: APP_ROUTE_PATHS.platformTenants,
        icon: Building2,
        isVisible: (context) => context.platformRole === 'SUPER_ADMIN',
        isActive: prefixMatch('/platform/tenants'),
      },
    ],
  },
]

/** German users read "HU/AU fällig" on the due list entry (AUT-4309). */
function withInspectionLabel(item: NavItem, context: NavAccessContext): NavItem {
  return item.id === 'pickerl-due' && context.capabilities?.huAu === true
    ? { ...item, labelKey: 'modules.pickerlDue_huAu' }
    : item
}

/** The groups with at least one entry the user may see, in display order. Empty groups are dropped. */
export function getVisibleNavGroups(context: NavAccessContext, groups: readonly NavGroup[] = NAV_GROUPS): NavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => item.isVisible(context))
        .map((item) => (item.resolveTo ? { ...item, to: item.resolveTo(context) } : item))
        .map((item) => withInspectionLabel(item, context)),
    }))
    .filter((group) => group.items.length > 0)
}
