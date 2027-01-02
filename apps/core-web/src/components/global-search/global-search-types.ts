import { can, type Access } from '@/access/access'
import type { PermissionId } from '@/access/permission-ids.generated'
import {
  ArrowRightLeft,
  Building2,
  CalendarCheck,
  Calendar,
  Car,
  CarFront,
  CircleDot,
  ClipboardCheck,
  ClipboardList,
  ListChecks,
  Clock,
  History,
  FileSignature,
  FileText,
  MapPin,
  Package,
  ReceiptEuro,
  ReceiptText,
  ShoppingCart,
  Store,
  TriangleAlert,
  Truck,
  UserCheck,
  UserRound,
  Users,
  Wrench,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { SearchResultType } from '@/api/search'
import type nav from '../../../../../locales/de/nav.json'

type SearchGroupLabelKey = `nav:globalSearch.groups.${keyof typeof nav.globalSearch.groups}`

type SearchTypeEntry = {
  icon: LucideIcon
  labelKey: SearchGroupLabelKey
  /** Typed as `<prefix>:` in front of the query to search this type only. */
  prefix: string
}

/** One entry per search type: drives the group icon and label, the prefix filters and the help text. */
export const SEARCH_TYPE_REGISTRY: Record<SearchResultType, SearchTypeEntry> = {
  customer: { icon: UserRound, labelKey: 'nav:globalSearch.groups.customer', prefix: 'k' },
  vehicle: { icon: Car, labelKey: 'nav:globalSearch.groups.vehicle', prefix: 'fz' },
  stock_vehicle: { icon: Store, labelKey: 'nav:globalSearch.groups.stockVehicle', prefix: 'fz' },
  tyre_set: { icon: CircleDot, labelKey: 'nav:globalSearch.groups.tyreSet', prefix: 'rf' },
  workshop_order: { icon: Wrench, labelKey: 'nav:globalSearch.groups.workshopOrder', prefix: 'a' },
  mechanic_task: {
    icon: ClipboardCheck,
    labelKey: 'nav:globalSearch.groups.mechanicTask',
    prefix: 'mt',
  },
  appointment: { icon: Calendar, labelKey: 'nav:globalSearch.groups.appointment', prefix: 'tm' },
  booking_request: { icon: CalendarCheck, labelKey: 'nav:globalSearch.groups.bookingRequest', prefix: 'oa' },
  estimate: { icon: FileSignature, labelKey: 'nav:globalSearch.groups.estimate', prefix: 'kv' },
  sales_order: { icon: ClipboardList, labelKey: 'nav:globalSearch.groups.salesOrder', prefix: 'ka' },
  vehicle_sale: { icon: CarFront, labelKey: 'nav:globalSearch.groups.vehicleSale', prefix: 'vk' },
  invoice: { icon: FileText, labelKey: 'nav:globalSearch.groups.invoice', prefix: 'r' },
  credit_note: { icon: ReceiptEuro, labelKey: 'nav:globalSearch.groups.creditNote', prefix: 'g' },
  legacy_open_item: {
    icon: History,
    labelKey: 'nav:globalSearch.groups.legacyOpenItem',
    prefix: 'op',
  },
  part: { icon: Package, labelKey: 'nav:globalSearch.groups.part', prefix: 't' },
  labor_operation: { icon: Clock, labelKey: 'nav:globalSearch.groups.laborOperation', prefix: 'aw' },
  vendor: { icon: Truck, labelKey: 'nav:globalSearch.groups.vendor', prefix: 'l' },
  purchase_order: { icon: ShoppingCart, labelKey: 'nav:globalSearch.groups.purchaseOrder', prefix: 'b' },
  purchase_invoice: { icon: ReceiptText, labelKey: 'nav:globalSearch.groups.purchaseInvoice', prefix: 'er' },
  stock_transfer: { icon: ArrowRightLeft, labelKey: 'nav:globalSearch.groups.stockTransfer', prefix: 'um' },
  inventory_count: { icon: ListChecks, labelKey: 'nav:globalSearch.groups.inventoryCount', prefix: 'iv' },
  vehicle_notice: { icon: TriangleAlert, labelKey: 'nav:globalSearch.groups.vehicleNotice', prefix: 'ak' },
  employee: { icon: Users, labelKey: 'nav:globalSearch.groups.employee', prefix: 'm' },
  user: { icon: UserCheck, labelKey: 'nav:globalSearch.groups.user', prefix: 'u' },
  legal_entity: { icon: Building2, labelKey: 'nav:globalSearch.groups.legalEntity', prefix: 'f' },
  site: { icon: MapPin, labelKey: 'nav:globalSearch.groups.site', prefix: 's' },
}

const SEARCH_TYPES = Object.keys(SEARCH_TYPE_REGISTRY) as SearchResultType[]

// Mirrors SearchQueryDto: at most 100 characters.
const MAX_QUERY_LENGTH = 100
const PREFIX_PATTERN = /^([a-z]+):\s*/i

export type ParsedSearchInput = { q: string; types?: SearchResultType[] }

/** Splits an optional `k:`/`fz:`/`a:`/`r:`/`t:` prefix off the input. An unknown prefix stays part of the query. */
export function parseSearchInput(input: string): ParsedSearchInput {
  const trimmed = input.trim()
  const match = PREFIX_PATTERN.exec(trimmed)
  const prefix = match?.[1].toLowerCase()
  const types = SEARCH_TYPES.filter((type) => SEARCH_TYPE_REGISTRY[type].prefix === prefix)

  if (!match || types.length === 0) return { q: trimmed.slice(0, MAX_QUERY_LENGTH).trim() }
  return { q: trimmed.slice(match[0].length, match[0].length + MAX_QUERY_LENGTH).trim(), types }
}

/** Mirrors the backend rule (SearchQueryDto): two characters, or one when the input is only digits. */
export function isSearchableQuery(q: string): boolean {
  return /^(\d+|.{2,})$/s.test(q)
}

type SearchRole = 'OWNER' | 'ADMIN' | 'SALES' | 'DEMO' | 'ACCOUNTING' | 'TECH'

/** Mirrors `allowedRoles` of the API search providers (core-api/src/search); a core-api spec compares both. */
const SEARCH_TYPE_ROLES: Record<SearchResultType, readonly SearchRole[]> = {
  customer: ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'],
  vehicle: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  stock_vehicle: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  tyre_set: ['OWNER', 'ADMIN', 'SALES'],
  workshop_order: ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'],
  mechanic_task: ['TECH'],
  appointment: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  booking_request: ['OWNER', 'ADMIN', 'SALES'],
  estimate: ['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'],
  sales_order: ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'],
  vehicle_sale: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  invoice: ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'],
  credit_note: ['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'],
  legacy_open_item: ['OWNER', 'ADMIN', 'ACCOUNTING'],
  part: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  labor_operation: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  vendor: ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'],
  purchase_order: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  purchase_invoice: ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING'],
  stock_transfer: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  inventory_count: ['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'],
  vehicle_notice: ['OWNER', 'ADMIN', 'SALES', 'DEMO'],
  employee: ['OWNER', 'ADMIN'],
  user: ['OWNER', 'ADMIN'],
  legal_entity: ['OWNER', 'ADMIN'],
  site: ['OWNER', 'ADMIN'],
}

/** Search types the server returns for a role; nothing for an unknown role. */
export function searchTypesForRole(role: string | null | undefined): SearchResultType[] {
  return SEARCH_TYPES.filter((type) => (SEARCH_TYPE_ROLES[type] as readonly string[]).includes(role ?? ''))
}

/** Mirrors the API for a member with custom roles only: the right of the record type's list (a core-api spec compares). */
const SEARCH_TYPE_PERMISSIONS: Partial<Record<SearchResultType, PermissionId>> = {
  customer: 'customer.read',
  vehicle: 'vehicle.read',
  stock_vehicle: 'vehicle_stock.read',
  tyre_set: 'tyre.set.read',
  workshop_order: 'workshop.order.read',
  appointment: 'workshop.planner.read',
  booking_request: 'online_booking.request.read',
  estimate: 'workshop.estimate.read',
  sales_order: 'sales.order.read',
  vehicle_sale: 'vehicle_sale.read',
  invoice: 'invoice.read',
  credit_note: 'credit_note.read',
  legacy_open_item: 'legacy_open_item.read',
  part: 'stock.read',
  labor_operation: 'labor.read',
  vendor: 'vendor.read',
  purchase_order: 'purchase.order.read',
  purchase_invoice: 'purchase.invoice.read',
  stock_transfer: 'stock.transfer.read',
  inventory_count: 'stock.count.read',
  vehicle_notice: 'vehicle.notice.read',
}

/** Search types the server returns to a member without a system role. */
export function searchTypesForPermissions(access: Access): SearchResultType[] {
  return SEARCH_TYPES.filter((type) => {
    const permission = SEARCH_TYPE_PERMISSIONS[type]
    return permission !== undefined && can(access, permission)
  })
}

/** One entry per distinct prefix, labelled by the first type that uses it; `allowed` limits it to those types. */
export function getSearchPrefixes(
  allowed: readonly SearchResultType[] = SEARCH_TYPES,
): { prefix: string; type: SearchResultType }[] {
  const types = SEARCH_TYPES.filter((type) => allowed.includes(type))
  return types.filter(
    (type, index) =>
      types.findIndex((other) => SEARCH_TYPE_REGISTRY[other].prefix === SEARCH_TYPE_REGISTRY[type].prefix) ===
      index,
  ).map((type) => ({ prefix: SEARCH_TYPE_REGISTRY[type].prefix, type }))
}
