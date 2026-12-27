import request from 'supertest';
import { WeeklyReportDataService } from '../../src/reports/weekly-report/weekly-report-data.service.js';
import { runWithTenantContext } from '../tenant-test-utils.js';
import type { VehicleStockSuite } from './vehicle-stock-suite.js';

/** The revenue figures of every report a vehicle sale shows up in, around today. */
export async function readSaleReports(suite: VehicleStockSuite) {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const get = (url: string) =>
    request(suite.app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${suite.authToken}`);
  const revenue = await get(
    `/api/finance/revenue-report?from=${day(-2)}&to=${day(2)}`,
  ).expect(200);
  const dashboard = await get('/api/finance/dashboard-revenue').expect(200);
  const margin = await get(
    `/api/vehicle-stock/reports/margin?from=${day(-2)}&to=${day(2)}&limit=100`,
  ).expect(200);
  const owner = await suite.basePrisma.user.findFirstOrThrow({
    where: { firebaseUid: `e2e-user-${suite.tenantId}` },
  });
  // The weekly report is built from the signed-in user's context, not from a route.
  const weekly = await runWithTenantContext(
    suite.tenantId,
    async () =>
      suite.app.get(WeeklyReportDataService).load({
        siteId: owner.active_site_id as string,
        timeZone: 'Europe/Vienna',
        period: { from: day(-2), to: day(2), iso_week: '2026-W01' },
      }),
    {
      userId: owner.firebaseUid ?? '',
      role: 'OWNER',
      activeSiteId: owner.active_site_id,
    },
  );
  return {
    revenueNet: Number(revenue.body.totals.net),
    revenueGross: Number(revenue.body.totals.gross),
    dashboard: Number(dashboard.body.current.total),
    weekly: Number(weekly.revenue.totals.net),
    marginRevenue: Number(margin.body.totals.sale_price_total),
    margin: Number(margin.body.totals.gross_margin_total),
    sellers: margin.body.totals.by_seller.reduce(
      (total: number, row: { sale_price_total: string }) =>
        total + Number(row.sale_price_total),
      0,
    ) as number,
  };
}
