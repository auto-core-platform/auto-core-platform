import { mockSetupStatus } from '../utils/tenant-setup-mock';
import { expect, type Page } from '@playwright/test';
import { DE_COMMON } from './de-common';
import { KPI_SITE, kpiReport } from '../fixtures/workshop-kpi';
import { AutoCorePage } from '../pom/AutoCorePage';
import { mockCursorList } from '../utils/cursor-list-mock';
import { mockGewaehrleistungDueRow } from '../utils/gewaehrleistung-due-rows';
import {
  createMockCustomer,
  createMockInventoryItem,
  createMockListResponse,
  createMockSalesOrder,
  createMockVehicleListItem,
} from '../utils/mock-factories';
import { mockJson } from '../utils/start-service-mocks';

/** Data for every request of the dashboard, so that no card of a screenshot shows a load error, a skeleton or an empty value. */

const WIDGETS = [
  {
    id: 'widget-list-1',
    name: 'Lagerartikel',
    sourceKey: 'inventory',
    sourceLabel: 'Lager',
    href: '/inventory?search=',
    displayType: 'list',
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'widget-metric-1',
    name: 'Auftragswert',
    sourceKey: 'sales-orders',
    sourceLabel: 'Kundenaufträge',
    href: '/sales-orders?search=',
    displayType: 'metric',
    metricCalculation: 'sum',
    metricField: 'total_amount',
    createdAt: '2026-01-02T00:00:00Z',
  },
];

const REVENUE = {
  siteCount: 1,
  current: { from: '2026-06-01', to: '2026-06-15', total: '96500.00', labor: '38822.40', parts: '21677.60', vehicles: '36000.00', other: '0.00' },
  previous: { from: '2026-05-01', to: '2026-05-15', total: '81000.00', labor: '35000.00', parts: '18000.00', vehicles: '28000.00', other: '0.00' },
};

const RECEIVABLES = {
  referenceDate: '2026-06-15',
  totalOutstanding: '24870.55',
  totalOverdue: '5224.16',
  invoiceCount: 12,
  nonEurInvoiceCount: 0,
  totalCustomerCredit: '0.00',
  creditInvoiceCount: 0,
  buckets: [],
};

const CURRENT_KPIS = { utilisation_percent: '83.30', productivity_percent: '94.20', labor_net_revenue: '38822.40', sold_hours: '303.30', closed_orders: 41 };
const PREVIOUS_KPIS = { utilisation_percent: '78.10', productivity_percent: '91.50', labor_net_revenue: '35000.00', sold_hours: '273.40', closed_orders: 37 };

/** Number of vehicles due within 30, 60 and 90 days. */
const PICKERL_DUE: Record<string, number> = { '30': 4, '60': 9, '90': 15 };

export async function mockVisualDashboard(page: Page) {
  await mockJson(page, '/api/dashboard-widgets', { data: WIDGETS, defaultsOffered: true });
  await mockJson(
    page,
    '/api/inventory',
    createMockListResponse([
      createMockInventoryItem({ id: '1', sku: 'BRK-001', name: 'Bremsbeläge', brand: 'Bosch', status: 'ACTIVE' }),
      createMockInventoryItem({ id: '2', sku: 'OIL-005', name: 'Motoröl 5W-30', brand: 'Castrol', status: 'ACTIVE' }),
    ]),
  );
  await mockJson(
    page,
    '/api/sales-orders',
    createMockListResponse([
      createMockSalesOrder({ id: 'so-1', order_number: 'SO-2026-0001', total_amount: '1250.00' }),
      createMockSalesOrder({ id: 'so-2', order_number: 'SO-2026-0002', total_amount: '750.00' }),
    ]),
  );

  // The setup checklist: some steps are open, so the card stays visible.
  await mockJson(page, '/api/tenant-setup/status', mockSetupStatus(['company', 'site', 'team']));
  await mockCursorList(page, { path: '/api/customers', rows: [createMockCustomer()] });
  await mockCursorList(page, { path: '/api/vehicles', rows: [createMockVehicleListItem()] });
  await mockCursorList(page, { path: '/api/workshop/orders', rows: [] });

  await mockJson(page, '/api/me/sites', [KPI_SITE]);
  await mockJson(page, '/api/finance/dashboard-revenue', REVENUE);
  await mockJson(page, '/api/finance/receivables/summary', RECEIVABLES);
  await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [0, 1, 2].map(mockGewaehrleistungDueRow) });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => {
    const window = new URL(route.request().url()).searchParams.get('window') ?? '';
    return route.fulfill({ json: createMockListResponse([], PICKERL_DUE[window]) });
  });
  await mockJson(page, '/api/vehicle-stock/reports/stock-age', {
    data: [],
    meta: { total: 0 },
    summary: { over_90_count: 3, over_90_cost_basis: '42500.00', bucket_counts: {} },
  });
  await mockJson(page, '/api/agent-supervision/summary', { count: 2, expires_today_count: 0 });
  await mockJson(page, '/api/reports/workshop-kpi-targets', {
    siteId: KPI_SITE.id,
    utilisationTargetPercent: '80.00',
    productivityTargetPercent: '95.00',
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from') ?? '';
    const report = kpiReport(from, params.get('to') ?? '', 'mechanic');
    return route.fulfill({ json: { ...report, totals: { ...report.totals, ...(from.startsWith('2026-06') ? CURRENT_KPIS : PREVIOUS_KPIS) } } });
  });
}

/** The dashboard fills in from several requests and lazy text bundles: waits for the data of the parts that come last. */
export async function expectVisualDashboardReady(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
  await expect(page.getByText('BRK-001')).toBeVisible();
  await expect(page.getByTestId('onboarding-progress')).toBeVisible();
  await expect(page.getByTestId('revenue-total')).toBeVisible();
  await expect(page.getByTestId('receivables-overdue')).toBeVisible();
  await expect(page.getByTestId('agent-supervision-dashboard-summary')).toBeVisible();
  await expect(page.getByTestId('leave-requests-dashboard-count')).toBeVisible();
  await expect(page.getByTestId('kpi-as-of')).toBeVisible();
}
