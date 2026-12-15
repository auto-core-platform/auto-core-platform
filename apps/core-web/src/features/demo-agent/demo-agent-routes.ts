import { isKnownAppPath, LOGIN_PATH } from '@/lib/app-route-paths'
import { isMechanicPath } from '@/lib/shell-paths'
import { isPublicApprovalPath } from '@/lib/public-approval-path'
import { isPublicBookingPath } from '@/lib/public-booking-path'

export type DemoIds = {
  workshopOrderId: string | null
  invoiceId: string | null
  purchaseOrderId: string | null
  vehicleStockId: string | null
  /** Plate of an existing vehicle the agent can type into the intake search. */
  demoLicensePlate: string | null
  /** Public online booking slug (/book/<slug>) for the QR code. */
  bookingSlug: string | null
  /** Newest order created from an accepted online booking request. */
  latestBookingOrderId: string | null
  /** Its status: SCHEDULED orders need "Termin annehmen" in the intake dialog before check-in. */
  latestBookingOrderStatus: string | null
  /** Plate of that order's vehicle, for the intake search. */
  latestBookingPlate: string | null
  /** Its scheduled start (ISO), so the planner opens on that day. */
  latestBookingStartAt: string | null
}

type DemoRoute = {
  template: string
  idKey: 'workshopOrderId' | 'invoiceId' | 'purchaseOrderId' | 'vehicleStockId'
  fallback: string
}

/** Placeholder routes the agent may use. The most specific template comes first. */
const DEMO_ROUTES: readonly DemoRoute[] = [
  {
    template: '/workshop/orders/:demo/check-in',
    idKey: 'workshopOrderId',
    fallback: '/workshop/orders',
  },
  {
    template: '/workshop/orders/:demo',
    idKey: 'workshopOrderId',
    fallback: '/workshop/orders',
  },
  {
    template: '/sales/invoices/:demo',
    idKey: 'invoiceId',
    fallback: '/sales/invoices',
  },
  {
    template: '/purchase-orders/:demo',
    idKey: 'purchaseOrderId',
    fallback: '/purchase-orders',
  },
  {
    template: '/vehicle-stock/:demo',
    idKey: 'vehicleStockId',
    fallback: '/vehicle-stock',
  },
]

export type DemoTourStation = {
  route: string
  /** Anchors for highlightElement. */
  tourIds: readonly string[]
  /** Anchors for clickElement (buttons, tabs, rows). */
  clickIds?: readonly string[]
  /** Anchors for fillField (search and input fields). */
  fillIds?: readonly string[]
}

/** Demo stations: the route the agent opens and the `data-tour` anchors it can use there. */
const BOOKING_ACCEPT_ANCHORS = 15

export const DEMO_TOUR_STATIONS: readonly DemoTourStation[] = [
  { route: '/dashboard', tourIds: ['dashboard-kpis', 'dashboard-widgets'] },
  {
    route: '/workshop/booking-requests',
    tourIds: ['booking-requests-list'],
    // One accept button per visible request, in list order (a demo room books more than three).
    clickIds: [
      ...Array.from({ length: BOOKING_ACCEPT_ANCHORS }, (_, index) => `booking-accept-${index + 1}`),
      'booking-accept-confirm',
    ],
  },
  { route: '/workshop/planner', tourIds: ['planner-board'] },
  { route: '/mechanic/queue', tourIds: ['mechanic-queue'] },
  {
    route: '/workshop/intake',
    tourIds: ['intake-search-results', 'intake-today-list'],
    fillIds: [
      'intake-search-input',
      'intake-customer-address_street',
      'intake-customer-address_zip',
      'intake-customer-address_city',
      'intake-odometer',
      'intake-fuel',
    ],
    clickIds: ['intake-first-result-action', 'intake-customer-save', 'intake-scheduled-take', 'intake-create-order'],
  },
  {
    route: '/workshop/orders/:demo/check-in',
    tourIds: ['checkin-flow'],
    clickIds: [
      'checklist-pass-all',
      'checkin-step-1-tab',
      'checkin-step-2-tab',
      'checkin-step-3-tab',
      'checkin-next-btn',
    ],
  },
  {
    route: '/workshop/orders/:demo',
    tourIds: ['order-details', 'order-tasks', 'order-checkout'],
    // Opens the mechanic picker; its options are order-mechanic-<name slug>, e.g. order-mechanic-florian-brandl.
    clickIds: ['order-assign-mechanic'],
  },
  { route: '/workshop/board', tourIds: ['board-header', 'board-columns'] },
  {
    route: '/workshop/pick-list',
    tourIds: ['picklist-orders', 'picklist-drawer'],
    clickIds: ['picklist-first-order', 'picklist-drawer-close'],
  },
  { route: '/purchase-orders/shortages', tourIds: ['shortages-queue'] },
  { route: '/purchase-orders/:demo', tourIds: ['po-detail'] },
  { route: '/purchase-bills/new', tourIds: ['purchase-bill-form'] },
  { route: '/sales/invoices/:demo', tourIds: ['invoice-detail'] },
  { route: '/vehicle-stock/purchases/new', tourIds: ['vehicle-purchase-form'] },
  { route: '/vehicle-stock/:demo', tourIds: ['vehicle-stock-detail'] },
  { route: '/vehicle-stock/sales/new', tourIds: ['vehicle-sale-form'] },
  {
    route: '/agent/supervision',
    tourIds: ['agent-approvals', 'agent-activity', 'agent-shadow'],
    clickIds: ['agent-approvals', 'agent-activity', 'agent-shadow'],
  },
]

const STATION_HINT = `Use one of these routes: ${DEMO_TOUR_STATIONS.map((station) => station.route).join(', ')}.`

export type ResolvedDemoRoute =
  { kind: 'resolved'; path: string; usedFallback: boolean } | { kind: 'invalid'; reason: string }

function normalizeRoute(route: string): string {
  const trimmed = route.trim()
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, '') : withSlash
}

/** Replaces `:demo` with an existing record id of the tenant, or falls back to the list view. */
export function resolveDemoRoute(route: string, demoIds: DemoIds | null): ResolvedDemoRoute {
  if (typeof route !== 'string' || route.trim() === '') {
    return { kind: 'invalid', reason: 'No route was given.' }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(route.trim()) || route.trim().startsWith('//')) {
    return {
      kind: 'invalid',
      reason: 'Only in-app paths such as /workshop/orders are allowed.',
    }
  }

  const path = normalizeRoute(route)
  if (!path.includes(':demo')) {
    const pathname = path.split(/[?#]/)[0]
    if (!isKnownAppPath(pathname)) {
      return {
        kind: 'invalid',
        reason: `The route ${pathname} does not exist in the app. ${STATION_HINT}`,
      }
    }
    return { kind: 'resolved', path, usedFallback: false }
  }

  const match = DEMO_ROUTES.find((candidate) => candidate.template === path)
  if (!match) {
    return {
      kind: 'invalid',
      reason: `Unknown demo route ${path}. ${STATION_HINT}`,
    }
  }

  const id = demoIds?.[match.idKey] ?? null
  if (!id) {
    return { kind: 'resolved', path: match.fallback, usedFallback: true }
  }
  return {
    kind: 'resolved',
    path: match.template.replace(':demo', encodeURIComponent(id)),
    usedFallback: false,
  }
}

/** Mechanic tablet pages run in their own shell without the widget, so they open in a new tab. */
export function opensInMechanicTab(path: string): boolean {
  return isMechanicPath(path.split(/[?#]/)[0])
}

/** Public pages and print views never show the widget. */
export function isDemoAgentHiddenPath(pathname: string): boolean {
  return (
    pathname.startsWith(LOGIN_PATH) ||
    isPublicBookingPath(pathname) ||
    isPublicApprovalPath(pathname) ||
    /\/print\/?$/.test(pathname)
  )
}
