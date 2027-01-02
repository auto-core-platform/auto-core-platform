import { Users } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import deNav from '../../../../../locales/de/nav.json'
import enNav from '../../../../../locales/en/nav.json'
import { getVisibleNavGroups, NAV_GROUPS, type NavAccessContext, type NavGroup } from './nav-config'

afterEach(() => {
  vi.unstubAllEnvs()
})

/** Every `to` of the flat sidebar list before AUT-656, plus /settings, which lived in the footer. */
const FORMER_SIDEBAR_ROUTES = [
  '/dashboard',
  '/platform/tenants',
  '/agent/supervision',
  '/customers',
  '/vehicles',
  '/vehicles/pickerl-due',
  '/vehicles/gewaehrleistung-due',
  '/vehicle-stock',
  '/sales-orders',
  '/sales/invoices',
  '/workshop/orders',
  '/workshop/board',
  '/workshop/planner',
  '/workshop/capacity',
  '/workshop/reports/kpis',
  '/workshop/loaner-vehicles',
  '/workshop/tyre-storage',
  '/hr/employees',
  '/inventory',
  '/stock-transfers',
  '/vendors',
  '/purchase-orders',
  '/finance/credit-notes',
  '/finance/accounting-export-readiness',
  '/finance/legacy-open-items',
  '/purchase-bills',
  '/settings/finance',
  '/settings',
] as const

/** Entries every role sees. */
const UNGATED_ROUTES = [
  '/dashboard',
  '/customers',
  '/sales-orders',
  '/sales/invoices',
  '/workshop/intake',
  '/workshop/orders',
  '/settings',
  '/settings/finance',
  '/settings/revenue-groups',
]

/** Loaner vehicles follow `loaner.vehicle.read`: TECH does not hold it (AUT-2493). */
const LOANER_ROUTE = '/workshop/loaner-vehicles'
const LOANER_ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING']

/** Teile-Kommissionierung follows `workshop.order.read`: TECH does not hold it (AUT-2053). */
const PICK_LIST = '/workshop/pick-list'
const PICK_ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING']

/** Follows `tyre.set.read`: ACCOUNTING, DEMO and TECH do not hold it (AUT-2314). */
const TYRE_STORAGE = '/workshop/tyre-storage'
const AGENT = '/agent/supervision'
const CAMPAIGNS = '/vehicles/open-campaigns'
/** Follows `vehicle.party.manage` (AUT-4697). */
const OLD_PAYERS = '/vehicles/old-payers'
const KPI = '/workshop/reports/kpis'
const ESTIMATES = '/workshop/estimates'
const WARRANTY_CLAIMS = '/workshop/warranty-claims'
const HR = '/hr/employees'
/** Without `employee.read` "Personal" leads to the own time clock (AUT-3019). */
const HR_CLOCK = '/hr/clock'
const CREDIT_NOTES = '/finance/credit-notes'
/** Follows the accounting_export.* permissions of the export tab; same roles as the readiness page. */
const EXPORT_SETTINGS = '/settings/finance?subtab=accounting-export'
const EXPORT_READINESS = '/finance/accounting-export-readiness'
const RECEIVABLES = '/finance/receivables'
const PAYABLES = '/finance/payables'
const REVENUE = '/finance/revenue'
const PAYMENT_JOURNAL = '/finance/payment-journal'
/** Follows `cash_register.transfer.record` (AUT-4490): everyone who works at a register. */
const CASH_BOOK = '/finance/cash-book'
/** Follows `finance.receivables.read` (AUT-3330). */
const RECAPITULATIVE = '/finance/recapitulative-statement'
const GROSS_PROFIT = '/finance/gross-profit'
const LEGACY_OPEN_ITEMS = '/finance/legacy-open-items'
const PLATFORM = '/platform/tenants'
/** Follows `stock.valuation.read`: owner, admin and accounting (AUT-3146). */
const INVENTORY_VALUE = '/inventory-value'
const INVENTORY_COUNTS = '/inventory-counts'
/** `/inventory` follows `stock.read`, `/stock-transfers` follows `stock.transfer.read`: ACCOUNTING and TECH lack them (AUT-2748). */
const STOCK_READ_ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'SALES', 'DEMO']
const STOCK_READ_ROUTES = ['/inventory', '/stock-transfers']
/** Follows `purchase.order.read`: ACCOUNTING and TECH do not hold it (AUT-1554). */
const PURCHASE_ORDERS = '/purchase-orders'
/** AUT-3298: follows `purchase.order.read` like Bestellungen. */
const SUPPLIER_RETURNS = '/supplier-returns'
/** Follows `purchase.invoice.read`: back office, DEMO and ACCOUNTING hold it, TECH does not (AUT-1521). */
const PURCHASE_BILLS = '/purchase-bills'
/** Follows `parts.requisition.purchase`: ACCOUNTING, DEMO and TECH do not hold it (AUT-2783). */
const PARTS_DEMAND = '/purchase-orders/shortages'
const PARTS_DEMAND_ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'SALES']

type RoleCase = {
  name: string
  role: FixtureRole
  platformRole: string | null
  agentFlag: boolean
  /** The gated entries this role sees on top of UNGATED_ROUTES. */
  gated: readonly string[]
}

/** `/vehicles` follows `vehicle.read`: ACCOUNTING and TECH do not hold it (AUT-1757). */
const VEHICLE_ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'SALES', 'DEMO']
/** `/vehicles/pickerl-due` follows `vehicle.pickerl.read`: ACCOUNTING and TECH do not hold it (AUT-1805). */
/** Warranty and stock list follow `vehicle_stock.*`: ACCOUNTING and TECH lack them (AUT-1776). */
const STOCK_ROLES: readonly FixtureRole[] = VEHICLE_ROLES
const STOCK_ROUTES = ['/vehicles/gewaehrleistung-due', '/vehicle-stock', '/vehicle-stock/transport-damages']
/** The stock reports follow `vehicle_stock.report.read`: ACCOUNTING reads them (AUT-3609), TECH does not. */
const STOCK_REPORT_ROLES: readonly FixtureRole[] = [...VEHICLE_ROLES, 'ACCOUNTING']
/** The arrival check writes (`vehicle_stock.update`): DEMO may not (AUT-4603). */
const ARRIVAL_ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'SALES']
const PICKERL_ROLES: readonly FixtureRole[] = VEHICLE_ROLES
/** `/vehicle-stock/orders` follows `vehicle_order.read`: ACCOUNTING holds it, TECH does not (AUT-4544). */
const ORDER_ROLES: readonly FixtureRole[] = [...VEHICLE_ROLES, 'ACCOUNTING']
/** `/vendors` follows `vendor.read`: ACCOUNTING holds it (AUT-1826), TECH does not (AUT-1827). */
const VENDOR_ROLES: readonly FixtureRole[] = [...VEHICLE_ROLES, 'ACCOUNTING']

/** Board, capacity and planner follow `workshop.board.read` / `workshop.capacity.read` / `workshop.planner.read`: ACCOUNTING and TECH lack them (AUT-1854, AUT-2412). */
const WORKSHOP_BOARD_ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'SALES', 'DEMO']

const ROLE_CASES: RoleCase[] = [
  {
    name: 'OWNER, agent flag on',
    role: 'OWNER',
    platformRole: null,
    agentFlag: true,
    gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, AGENT, INVENTORY_COUNTS, INVENTORY_VALUE, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS, OLD_PAYERS],
  },
  {
    name: 'OWNER, agent flag off',
    role: 'OWNER',
    platformRole: null,
    agentFlag: false,
    gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, INVENTORY_COUNTS, INVENTORY_VALUE, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS, OLD_PAYERS],
  },
  {
    name: 'ADMIN, agent flag on',
    role: 'ADMIN',
    platformRole: null,
    agentFlag: true,
    gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, AGENT, INVENTORY_COUNTS, INVENTORY_VALUE, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS, OLD_PAYERS],
  },
  {
    name: 'ADMIN, agent flag off',
    role: 'ADMIN',
    platformRole: null,
    agentFlag: false,
    gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, INVENTORY_COUNTS, INVENTORY_VALUE, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS, OLD_PAYERS],
  },
  { name: 'SALES, agent flag on', role: 'SALES', platformRole: null, agentFlag: true, gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, AGENT, INVENTORY_COUNTS, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, CASH_BOOK, PAYABLES, OLD_PAYERS] },
  { name: 'SALES, agent flag off', role: 'SALES', platformRole: null, agentFlag: false, gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, INVENTORY_COUNTS, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, CASH_BOOK, PAYABLES, OLD_PAYERS] },
  { name: 'DEMO, agent flag on', role: 'DEMO', platformRole: null, agentFlag: true, gated: [PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, HR, PAYABLES] },
  { name: 'DEMO, agent flag off', role: 'DEMO', platformRole: null, agentFlag: false, gated: [PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, HR, PAYABLES] },
  { name: 'ACCOUNTING, agent flag on', role: 'ACCOUNTING', platformRole: null, agentFlag: true, gated: [HR_CLOCK, PURCHASE_BILLS, INVENTORY_COUNTS, INVENTORY_VALUE, ESTIMATES, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS] },
  { name: 'ACCOUNTING, agent flag off', role: 'ACCOUNTING', platformRole: null, agentFlag: false, gated: [HR_CLOCK, PURCHASE_BILLS, INVENTORY_COUNTS, INVENTORY_VALUE, ESTIMATES, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS] },
  { name: 'TECH, agent flag on', role: 'TECH', platformRole: null, agentFlag: true, gated: [] },
  { name: 'TECH, agent flag off', role: 'TECH', platformRole: null, agentFlag: false, gated: [] },
  {
    name: 'SUPER_ADMIN (tenant ADMIN), agent flag on',
    role: 'ADMIN',
    platformRole: 'SUPER_ADMIN',
    agentFlag: true,
    gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, PLATFORM, AGENT, INVENTORY_COUNTS, INVENTORY_VALUE, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS, OLD_PAYERS],
  },
  {
    name: 'SUPER_ADMIN (tenant ADMIN), agent flag off',
    role: 'ADMIN',
    platformRole: 'SUPER_ADMIN',
    agentFlag: false,
    gated: [TYRE_STORAGE, PURCHASE_BILLS, PURCHASE_ORDERS, CAMPAIGNS, PLATFORM, INVENTORY_COUNTS, INVENTORY_VALUE, KPI, ESTIMATES, WARRANTY_CLAIMS, HR, CREDIT_NOTES, EXPORT_READINESS, EXPORT_SETTINGS, REVENUE, GROSS_PROFIT, RECEIVABLES, RECAPITULATIVE, PAYMENT_JOURNAL, CASH_BOOK, PAYABLES, LEGACY_OPEN_ITEMS, OLD_PAYERS],
  },
]

const ALL_ITEMS = NAV_GROUPS.flatMap((group) => group.items)

function visibleRoutes(context: NavAccessContext, groups?: readonly NavGroup[]) {
  return getVisibleNavGroups(context, groups).flatMap((group) => group.items.map((item) => item.to))
}

function activeItemIds(pathname: string, search = '') {
  return ALL_ITEMS.filter((item) => item.isActive(pathname, search)).map((item) => item.id)
}

function resolveKey(source: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], source)
}

describe('nav config: no route lost', () => {
  it.each(FORMER_SIDEBAR_ROUTES)('keeps %s in the navigation', (route) => {
    expect(ALL_ITEMS.map((item) => item.to)).toContain(route)
  })

  it('adds the stock reports, estimates, bank reconciliation, receivables, payment journal, gross profit, booking requests, open campaigns, vehicle order, old payer, cash book, dunning, collective invoice, stock value, supplier return and warranty claim entries and keeps one entry per route', () => {
    const routes = ALL_ITEMS.map((item) => item.to)

    expect(routes).toContain('/vehicle-stock/reports')
    expect(routes).toContain('/vehicle-stock/orders')
    expect(routes).toContain('/workshop/estimates')
    expect(routes).toContain('/finance/bank-reconciliation')
    expect(routes).toContain(RECEIVABLES)
    expect(routes).toContain(RECAPITULATIVE)
    expect(routes).toContain(PAYABLES)
    expect(routes).toContain(REVENUE)
    expect(routes).toContain(PAYMENT_JOURNAL)
    expect(routes).toContain(GROSS_PROFIT)
    expect(routes).toContain('/workshop/booking-requests')
    expect(routes).toContain(CAMPAIGNS)
    expect(routes).toContain(OLD_PAYERS)
    expect(routes).toContain(INVENTORY_COUNTS)
    expect(routes).toContain(INVENTORY_VALUE)
    expect(routes).toContain('/finance/dunning')
    expect(routes).toContain('/finance/collective-invoices')
    expect(routes).toContain(SUPPLIER_RETURNS)
    expect(routes).toContain('/workshop/warranty-claims')
    expect(new Set(routes).size).toBe(routes.length)
    expect(routes).toHaveLength(FORMER_SIDEBAR_ROUTES.length + 27)
  })
})

describe('nav config: finance settings links (AUT-2599)', () => {
  it('lists Buchhaltungsexport and Erlösgruppen under Finanzen with their labels', () => {
    const finance = NAV_GROUPS.find((group) => group.id === 'finance')
    const links = finance?.items.filter((item) => ['accounting-export-settings', 'revenue-groups'].includes(item.id)) ?? []
    expect(links.map((item) => item.to)).toEqual([EXPORT_SETTINGS, '/settings/revenue-groups'])
    expect(links.map((item) => deNav.modules[item.labelKey.replace('modules.', '') as keyof typeof deNav.modules])).toEqual([
      'Buchhaltungsexport',
      'Erlösgruppen',
    ])
  })

  it('marks only the export entry active on the export sub-tab and keeps Finanzeinstellungen for the rest', () => {
    expect(activeItemIds('/settings/finance', '?subtab=accounting-export')).toEqual(['accounting-export-settings'])
    expect(activeItemIds('/settings/finance')).toEqual(['finance'])
    expect(activeItemIds('/settings/revenue-groups')).toEqual(['revenue-groups'])
  })
})

describe('nav config: visibility per role (ticket table)', () => {
  it.each([
    ['German', { pickerl57a: false, huAu: true }, 'modules.pickerlDue_huAu'],
    ['Austrian', { pickerl57a: true, huAu: false }, 'modules.pickerlDue'],
    ['other', { pickerl57a: false, huAu: false }, undefined],
  ])('names the due list for a %s site (AUT-4309)', (_site, flags, labelKey) => {
    const context: NavAccessContext = {
      access: accessForRole('OWNER'),
      platformRole: null,
      capabilities: { nova: true, kaufvertragAt: true, willhabenExport: true, ...flags },
    }

    const entry = getVisibleNavGroups(context).flatMap((group) => group.items).find((item) => item.id === 'pickerl-due')

    expect(entry?.labelKey).toBe(labelKey)
  })

  it.each([false, true])('lists Mahnwesen only while dunningEnabled (%s)', (enabled) => {
    const context: NavAccessContext = {
      access: accessForRole('OWNER'),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
      dunningEnabled: enabled,
    }

    expect(visibleRoutes(context).includes('/finance/dunning')).toBe(enabled)
  })

  it.each([
    ['ACCOUNTING', true, true],
    ['ACCOUNTING', false, false],
    ['SALES', true, false],
  ] as const)('Sammelrechnungen for %s with the flag %s: %s', (role, enabled, shown) => {
    const context: NavAccessContext = { access: accessForRole(role), platformRole: null, counterCollectiveBillingEnabled: enabled }

    expect(visibleRoutes(context).includes('/finance/collective-invoices')).toBe(shown)
  })

  it.each([false, undefined])('hides /finance/bank-reconciliation when bankReconciliationEnabled is %s', (enabled) => {
    const context: NavAccessContext = {
      access: accessForRole('OWNER'),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
      bankReconciliationEnabled: enabled,
    }

    expect(visibleRoutes(context)).not.toContain('/finance/bank-reconciliation')
  })

  it.each(['OWNER', 'ADMIN'] as const)('shows /finance/bank-reconciliation for %s when flag is true', (role) => {
    const context: NavAccessContext = {
      access: accessForRole(role),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
      bankReconciliationEnabled: true,
    }

    expect(visibleRoutes(context)).toContain('/finance/bank-reconciliation')
  })

  it.each(['SALES', 'TECH'] as const)('hides /finance/bank-reconciliation for %s even when flag is true', (role) => {
    const context: NavAccessContext = {
      access: accessForRole(role),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
      bankReconciliationEnabled: true,
    }

    expect(visibleRoutes(context)).not.toContain('/finance/bank-reconciliation')
  })

  it.each([false, null])('hides the Pickerl entry when capability is %s', (enabled) => {
    const context = {
      access: accessForRole('OWNER'),
      platformRole: null,
      capabilities: enabled === null ? null : { nova: true, pickerl57a: enabled, huAu: false, kaufvertragAt: true, willhabenExport: true },
    }

    expect(visibleRoutes(context)).not.toContain('/vehicles/pickerl-due')
  })

  it.each(ROLE_CASES)('$name sees exactly the entries of the former sidebar', (roleCase) => {
    vi.stubEnv('VITE_FEATURE_AGENT_SUPERVISION', roleCase.agentFlag ? 'true' : 'false')

    const visible = visibleRoutes({
      access: accessForRole(roleCase.role),
      platformRole: roleCase.platformRole,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
    })

    const loaner = LOANER_ROLES.includes(roleCase.role) ? [LOANER_ROUTE] : []
    const vehicles = VEHICLE_ROLES.includes(roleCase.role) ? ['/vehicles'] : []
    const board = WORKSHOP_BOARD_ROLES.includes(roleCase.role) ? ['/workshop/board', '/workshop/capacity', '/workshop/planner'] : []
    const pickerl = PICKERL_ROLES.includes(roleCase.role) ? ['/vehicles/pickerl-due'] : []
    const stock = STOCK_ROLES.includes(roleCase.role) ? STOCK_ROUTES : []
    const stockReports = STOCK_REPORT_ROLES.includes(roleCase.role) ? ['/vehicle-stock/reports'] : []
    const arrival = ARRIVAL_ROLES.includes(roleCase.role) ? ['/vehicle-stock/arrival'] : []
    const vendors = VENDOR_ROLES.includes(roleCase.role) ? ['/vendors'] : []
    const orders = ORDER_ROLES.includes(roleCase.role) ? ['/vehicle-stock/orders'] : []
    const pick = PICK_ROLES.includes(roleCase.role) ? [PICK_LIST] : []
    const partsDemand = PARTS_DEMAND_ROLES.includes(roleCase.role) ? [PARTS_DEMAND] : []
    const stockRead = STOCK_READ_ROLES.includes(roleCase.role) ? STOCK_READ_ROUTES : []
    const returns = roleCase.gated.includes(PURCHASE_ORDERS) ? [SUPPLIER_RETURNS] : []
    expect([...visible].sort()).toEqual(
      [...UNGATED_ROUTES, ...loaner, ...vehicles, ...board, ...pickerl, ...stock, ...stockReports, ...arrival, ...vendors, ...orders, ...pick, ...partsDemand, ...stockRead, ...returns, ...roleCase.gated].sort(),
    )
  })

  it('shows ACCOUNTING the stock reports, and TECH not (AUT-3609)', () => {
    const routesOf = (role: 'ACCOUNTING' | 'TECH') => visibleRoutes({ access: accessForRole(role), platformRole: null })
    expect(routesOf('ACCOUNTING')).toContain('/vehicle-stock/reports')
    expect(routesOf('TECH')).not.toContain('/vehicle-stock/reports')
  })

  it.each(['ACCOUNTING', 'TECH'] as const)('hides warranty and stock entries from %s', (role) => {
    const visible = visibleRoutes({
      access: accessForRole(role),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
    })

    for (const route of STOCK_ROUTES) expect(visible).not.toContain(route)
  })

  it('hides the Fahrzeuge entry from ACCOUNTING', () => {
    const visible = visibleRoutes({
      access: accessForRole('ACCOUNTING'),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
    })

    expect(visible).not.toContain('/vehicles')
  })

  it('hides Werkstattboard and Werkstattkapazität from ACCOUNTING', () => {
    const visible = visibleRoutes({
      access: accessForRole('ACCOUNTING'),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
    })

    expect(visible).not.toContain('/workshop/board')
    expect(visible).not.toContain('/workshop/capacity')
  })

  it.each(['ACCOUNTING', 'TECH'] as const)('hides the Pickerl entry from %s', (role) => {
    const visible = visibleRoutes({
      access: accessForRole(role),
      platformRole: null,
      capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
    })

    expect(visible).not.toContain('/vehicles/pickerl-due')
  })

  it('hides a group whose entries are all hidden for the role', () => {
    const platformOnlyGroup: NavGroup = {
      id: 'platform-only',
      labelKey: 'groups.administration',
      items: [
        {
          id: 'platform-tenants',
          labelKey: 'modules.platformTenants',
          to: PLATFORM,
          icon: Users,
          isVisible: () => false,
          isActive: () => false,
        },
      ],
    }

    const visibleGroupIds = getVisibleNavGroups(
      { access: accessForRole('OWNER'), platformRole: null },
      [platformOnlyGroup, NAV_GROUPS[0]],
    ).map((group) => group.id)

    expect(visibleGroupIds).toEqual([NAV_GROUPS[0].id])
  })
})

describe('nav config: active state carried over from the former list', () => {
  it.each([
    ['/vehicles/stock', ['vehicle-stock']],
    ['/vehicles/pickerl-due', ['pickerl-due']],
    ['/vehicles/gewaehrleistung-due', ['gewaehrleistung-due']],
    ['/vehicles/42', ['vehicles']],
    ['/vehicle-stock/42', ['vehicle-stock']],
    ['/vehicle-stock/reports', ['vehicle-stock-reports']],
    ['/workshop/intake', ['workshop-intake']],
    ['/workshop/pick', ['workshop-pick']],
    ['/workshop/pick-list', ['workshop-pick']],
    ['/workshop/orders/wo-1', ['workshop-orders']],
    ['/purchase-invoices/new', ['purchase-bills']],
    ['/purchase-orders/shortages', ['parts-demand']],
    ['/purchase-orders/po-1', ['purchase-orders']],
    ['/sales/invoices/inv-1', ['sales-invoices']],
    ['/sales-orders/so-1', ['sales-orders']],
    ['/hr/clock', ['hr']],
    ['/', ['dashboard']],
    ['/dashboard', ['dashboard']],
  ])('marks only the expected entries active on %s', (pathname, expected) => {
    expect(activeItemIds(pathname)).toEqual(expected)
  })

  it.each([
    ['/settings', '', ['settings']],
    ['/settings/finance', '', ['finance']],
    ['/settings/api-keys', '', ['settings']],
  ])('splits the settings entries by path on %s', (pathname, search, expected) => {
    expect(activeItemIds(pathname, search)).toEqual(expected)
  })
})

describe('nav config: structure and labels', () => {
  it('uses unique group and item ids', () => {
    const groupIds = NAV_GROUPS.map((group) => group.id)
    const itemIds = ALL_ITEMS.map((item) => item.id)

    expect(new Set(groupIds).size).toBe(groupIds.length)
    expect(new Set(itemIds).size).toBe(itemIds.length)
  })

  it('shows each icon once per group and, ideally, once across the navigation', () => {
    for (const group of NAV_GROUPS) {
      const icons = group.items.map((item) => item.icon)
      expect(new Set(icons).size).toBe(icons.length)
    }
    const allIcons = ALL_ITEMS.map((item) => item.icon)
    expect(new Set(allIcons).size).toBe(allIcons.length)
  })

  it('resolves every group and item label in de and en', () => {
    const labelKeys = [...NAV_GROUPS.map((group) => group.labelKey), ...ALL_ITEMS.map((item) => item.labelKey)]

    for (const key of labelKeys) {
      expect(resolveKey(deNav, key), key).toEqual(expect.any(String))
      expect(resolveKey(enNav, key), key).toEqual(expect.any(String))
    }
  })

  it('lists the groups in the agreed order', () => {
    expect(NAV_GROUPS.map((group) => group.labelKey)).toEqual([
      'groups.overview',
      'groups.sales',
      'groups.workshop',
      'groups.vehicles',
      'groups.inventoryPurchasing',
      'groups.finance',
      'groups.administration',
    ])
  })
})

describe('nav config: booking requests (AUT-1153)', () => {
  const context = (role: 'OWNER' | 'SALES' | 'TECH', onlineBookingEnabled?: boolean): NavAccessContext => ({
    access: accessForRole(role),
    platformRole: null,
    capabilities: { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true },
    onlineBookingEnabled,
  })

  it.each([false, undefined])('hides /workshop/booking-requests when onlineBookingEnabled is %s', (enabled) => {
    expect(visibleRoutes(context('OWNER', enabled))).not.toContain('/workshop/booking-requests')
  })

  it.each(['OWNER', 'SALES'] as const)('shows it for %s when the flag is on', (role) => {
    expect(visibleRoutes(context(role, true))).toContain('/workshop/booking-requests')
  })

  it('hides it for a mechanic even when the flag is on', () => {
    expect(visibleRoutes(context('TECH', true))).not.toContain('/workshop/booking-requests')
  })
})
