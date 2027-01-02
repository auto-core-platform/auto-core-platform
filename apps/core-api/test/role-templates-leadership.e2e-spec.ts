import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  expectOk,
  setupRoleTemplateTenant,
  type RoleTemplateTenant,
} from './helpers/role-template-suite.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { enableEstimateSend } from './support/estimate-test-app.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4919: the copy of WORKSHOP_MANAGER and MANAGEMENT plays its working day without a refused step. */
describe('Ready-made leadership roles (e2e, AUT-4919)', () => {
  let app: INestApplication;
  let ctx: RoleTemplateTenant;
  let restoreEstimateSend: () => void;

  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createE2eApp(
      (builder) =>
        builder.overrideProvider(WorkshopEstimatePdfRenderer).useValue({
          render: () =>
            Promise.resolve(Buffer.from('%PDF-1.4 workshop estimate stub')),
        }),
      { productionErrorFilter: true },
    );
    installFakeInvoiceArchiveStorage(app);
    ctx = await setupRoleTemplateTenant(app);
    await seedReadySellerAndAccountingProfile(ctx.basePrisma, ctx.tenantId);
    await ctx.basePrisma.tenant.update({
      where: { id: ctx.tenantId },
      data: { person_report_enabled_at: new Date() },
    });
  });

  afterAll(async () => {
    restoreEstimateSend();
    await teardownTestApp(app, ctx.prisma);
  });

  async function seedCustomerAndVehicle(label: string) {
    const customer = await ctx.prisma.customer.create({
      data: {
        tenant_id: ctx.tenantId,
        first_name: 'Erika',
        last_name: `Musterfrau ${label}`,
        email: `aut4919-${label}-${Date.now()}@example.com`,
        type: 'PRIVATE',
        address_street: 'Ringstraße 9',
        address_zip: '8020',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    const vehicle = await ctx.prisma.vehicle.create({
      data: {
        tenant_id: ctx.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-4919-${label}-${Date.now()}`,
        customer_id: customer.id,
      },
    });
    return { customerId: customer.id, vehicleId: vehicle.id };
  }

  /** Created by the admin, so the employee has the default work schedule the leave screens need. */
  async function seedEmployee(
    name: string,
    role: 'MECHANIC' | 'SERVICE_ADVISOR' | 'WORKSHOP_MANAGER',
  ) {
    const employee = await expectOk(
      ctx.as(
        ctx.admin,
        ctx
          .api()
          .post('/api/employees')
          .send({ name, role, hiredOn: day(-400) }),
      ),
    );
    return employee.body.id as string;
  }

  /** Every URL answers 2xx for the member; all refusals are listed together. */
  async function expectAllReadable(bearer: string, urls: string[]) {
    const refused: string[] = [];
    for (const url of urls) {
      const response = await ctx.as(bearer, ctx.api().get(url));
      if (response.status >= 300) {
        refused.push(
          `${url} -> ${response.status} ${JSON.stringify(response.body)}`,
        );
      }
    }
    expect(refused).toEqual([]);
  }

  it('WORKSHOP_MANAGER plans, assigns, estimates, corrects, picks, decides leave, reads KPIs and invoices', async () => {
    const manager = await ctx.templateMember('WORKSHOP_MANAGER');
    const send = (req: request.Test) => ctx.as(manager.bearer, req);
    const ok = (req: request.Test) => expectOk(send(req));

    const ownId = await seedEmployee('Werkstattleitung', 'WORKSHOP_MANAGER');
    await ctx.prisma.employee.update({
      where: { id: ownId },
      data: { user_id: manager.userId },
    });
    const mechanicId = await seedEmployee('Mechanik Eins', 'MECHANIC');
    const secondMechanicId = await seedEmployee('Mechanik Zwei', 'MECHANIC');
    const advisorId = await seedEmployee('Beratung Eins', 'SERVICE_ADVISOR');
    const { customerId, vehicleId } = await seedCustomerAndVehicle('wm');

    // Planner, board and the pickers of the order screens.
    await expectAllReadable(manager.bearer, [
      `/api/workshop/planner?from=${day(0)}&to=${day(6)}`,
      `/api/workshop/planner/slots?fromDate=${day(1)}&durationMinutes=60`,
      `/api/workshop/planner/intake-day?from=${day(1)}&to=${day(2)}`,
      `/api/workshop/planner/search?q=Skoda&from=${day(0)}&to=${day(7)}`,
      '/api/workshop/board/active',
      `/api/workshop/capacity?weekStart=${day(0)}`,
      '/api/workshop/holidays',
      '/api/workshop/settings',
      '/api/workshop/resources',
      '/api/workshop/search?q=Skoda',
      '/api/bays',
      '/api/employees',
      '/api/sites',
      '/api/custom-fields/definitions',
      '/api/customers?search=Musterfrau',
      '/api/vehicles',
      '/api/labor/categories',
      '/api/labor/operations',
      '/api/labor/packages',
      '/api/search?q=Musterfrau',
    ]);

    // Create the order, add a task and its lines, edit the order.
    const order = await ok(
      ctx.api().post('/api/workshop/orders').send({
        customerId,
        vehicleId,
        odometer: 90_000,
        fuelLevel: 50,
        notes: 'Inspektion',
      }),
    );
    const orderId = order.body.id as string;
    const task = await ok(
      ctx
        .api()
        .post(`/api/workshop/orders/${orderId}/tasks`)
        .send({ title: 'Inspektion' }),
    );
    const taskId = task.body.id as string;
    await ok(
      ctx
        .api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'LABOR',
              itemNo: 'LAB-INSP',
              description: 'Inspektion',
              qty: 2,
              unitPrice: 80,
            },
            {
              type: 'PART',
              itemNo: 'FREI-1',
              description: 'Ölfilter',
              qty: 1,
              unitPrice: 20,
            },
          ],
        }),
    );
    await ok(
      ctx
        .api()
        .patch(`/api/workshop/orders/${orderId}`)
        .send({ workshopNote: 'Bitte Bremsen prüfen' }),
    );

    // Assign mechanic and service advisor.
    await ok(
      ctx
        .api()
        .patch('/api/workshop/board/assign')
        .send({ orderId, mechanicId }),
    );
    await ok(
      ctx
        .api()
        .patch('/api/workshop/board/assign')
        .send({ orderId, mechanicId: secondMechanicId }),
    );
    await ok(
      ctx
        .api()
        .patch(`/api/workshop/orders/${orderId}`)
        .send({ serviceAdvisorId: advisorId }),
    );
    const current = await ok(ctx.api().get(`/api/workshop/orders/${orderId}`));
    await ok(
      ctx
        .api()
        .post('/api/workshop/orders/service-advisor/bulk')
        .send({
          serviceAdvisorId: advisorId,
          orders: [{ id: orderId, expectedServiceAdvisorId: advisorId }],
        }),
    );
    expect(current.body.id).toBe(orderId);

    await expectAllReadable(manager.bearer, [
      '/api/workshop/orders',
      `/api/workshop/orders/${orderId}/history`,
      `/api/workshop/orders/${orderId}/billing-preview`,
      `/api/workshop/orders/${orderId}/documents`,
      `/api/workshop/orders/${orderId}/estimates`,
      `/api/labor/search?q=Service&workshopOrderId=${orderId}`,
      `/api/catalog/search?q=filter&workshopOrderId=${orderId}`,
      `/api/customers/${customerId}`,
      `/api/vehicles/${vehicleId}`,
    ]);

    // Estimate: create, send, record the customer's approval.
    const estimate = await ok(
      ctx.api().post(`/api/workshop/orders/${orderId}/estimates`),
    );
    const versionId = estimate.body.versions[0].id as string;
    await ok(ctx.api().post(`/api/workshop/estimates/${versionId}/send`));
    const sent = await ok(
      ctx.api().get(`/api/workshop/estimates/${versionId}`),
    );
    await ok(
      ctx
        .api()
        .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
        .send({
          decision: 'APPROVED',
          channel: 'PHONE',
          amount_quoted_gross: sent.body.total_gross ?? '216.00',
          note: 'Telefonisch bestätigt.',
        }),
    );

    // Part request of the free-text line: list, assign the catalog part.
    const part = await ctx.prisma.catalogItem.create({
      data: {
        tenant_id: ctx.tenantId,
        sku: `aut4919-${Date.now()}`,
        name: 'Ölfilter',
        cost_price: 4,
        retail_price: 20,
      },
    });
    const lines = await ctx.prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId, type: 'PART' },
    });
    await ok(ctx.api().get('/api/parts-requisitions/shortages'));
    await ok(ctx.api().get('/api/workshop/part-requests'));
    await ok(
      ctx
        .api()
        .post(`/api/workshop/part-requests/${lines[0].id}/assign`)
        .send({ catalogItemId: part.id }),
    );
    // A part that is not on stock goes on a requisition sheet (second order, so the first one can be picked).
    const second = await seedCustomerAndVehicle('wm-parts');
    const partsOrder = await ok(
      ctx
        .api()
        .post('/api/workshop/orders')
        .send({ ...second, odometer: 1_000, fuelLevel: 50 }),
    );
    const partsTask = await ok(
      ctx
        .api()
        .post(`/api/workshop/orders/${partsOrder.body.id}/tasks`)
        .send({ title: 'Teile bestellen' }),
    );
    await ok(
      ctx
        .api()
        .patch(
          `/api/workshop/orders/${partsOrder.body.id}/tasks/${partsTask.body.id}/line-items`,
        )
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'PART',
              itemNo: 'FREI-2',
              description: 'Bremsbelag',
              qty: 1,
              unitPrice: 40,
            },
          ],
        }),
    );
    const orderedLine = await ctx.prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: partsTask.body.id as string },
    });
    await ok(
      ctx
        .api()
        .post(`/api/workshop/part-requests/${orderedLine.id}/assign`)
        .send({ catalogItemId: part.id }),
    );
    await ok(
      ctx
        .api()
        .post('/api/parts-requisitions')
        .send({
          items: [{ workshopTaskLineItemId: orderedLine.id, quantity: 1 }],
        }),
    );

    // Correct a clocked time of the mechanic.
    const entry = await ctx.prisma.laborEntry.create({
      data: {
        tenant_id: ctx.tenantId,
        workshop_task_id: taskId,
        employee_id: secondMechanicId,
        started_at: new Date(Date.now() - 5 * 3_600_000),
        ended_at: new Date(Date.now() - 2 * 3_600_000),
      },
    });
    await ok(
      ctx
        .api()
        .get(`/api/workshop/orders/${orderId}/tasks/${taskId}/labor-entries`),
    );
    await ok(
      ctx
        .api()
        .patch(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/labor-entries/${entry.id}`,
        )
        .send({
          endedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
          reason: 'Zu spät gestoppt',
        }),
    );

    // Team leave: read, approve; team attendance: read and correct; board presence.
    const leave = await ctx.prisma.leaveRequest.create({
      data: {
        tenant_id: ctx.tenantId,
        employee_id: mechanicId,
        start_on: new Date(`${day(30)}T00:00:00Z`),
        end_on: new Date(`${day(30)}T00:00:00Z`),
        status: 'REQUESTED',
        minutes_charged: 480,
      },
    });
    await expectAllReadable(manager.bearer, [
      '/api/hr/leave',
      `/api/hr/leave/preview?employeeId=${mechanicId}&startOn=${day(40)}&endOn=${day(40)}`,
      `/api/hr/leave/planned-orders?employeeId=${mechanicId}&startOn=${day(30)}&endOn=${day(30)}`,
      '/api/hr/leave/settings',
      `/api/hr/attendance?from=${day(-7)}&to=${day(0)}`,
      `/api/hr/attendance/calendar?from=${day(-7)}&to=${day(0)}`,
      `/api/hr/attendance/day-totals?from=${day(-7)}&to=${day(0)}`,
      `/api/hr/attendance/summary?employeeId=${mechanicId}&day=${day(0)}`,
      `/api/hr/attendance/hints?from=${day(-7)}&to=${day(0)}`,
      `/api/hr/attendance/home-sites?day=${day(0)}`,
      '/api/hr/attendance/report-context',
      '/api/hr/attendance-requests',
    ]);
    await ok(ctx.api().post(`/api/hr/leave/${leave.id}/approve`));
    await ok(
      ctx
        .api()
        .post('/api/hr/attendance/shift')
        .send({
          employeeId: mechanicId,
          clockInAt: `${day(-2)}T06:00:00Z`,
          clockOutAt: `${day(-2)}T14:00:00Z`,
          breaks: [],
          note: 'Nachgetragen',
        }),
    );
    // The office side of leave: book for a colleague, cancel, reject; own time clock and own leave.
    const booked = await ok(
      ctx
        .api()
        .post('/api/hr/leave')
        .send({
          employeeId: secondMechanicId,
          startOn: day(60),
          endOn: day(66),
        }),
    );
    await ok(
      ctx
        .api()
        .post(`/api/hr/leave/${booked.body.id}/cancel`)
        .send({ reason: 'Termin verschoben' }),
    );
    const requested = await ctx.prisma.leaveRequest.create({
      data: {
        tenant_id: ctx.tenantId,
        employee_id: mechanicId,
        start_on: new Date(`${day(90)}T00:00:00Z`),
        end_on: new Date(`${day(90)}T00:00:00Z`),
        status: 'REQUESTED',
        minutes_charged: 480,
      },
    });
    await ok(
      ctx
        .api()
        .post(`/api/hr/leave/${requested.id}/reject`)
        .send({ reason: 'Zu viele Abwesenheiten' }),
    );
    await ok(ctx.api().get('/api/hr/me/leave'));
    await ok(ctx.api().post('/api/hr/me/clock').send({ type: 'CLOCK_IN' }));
    await ctx.prisma.attendanceEvent.create({
      data: {
        tenant_id: ctx.tenantId,
        employee_id: secondMechanicId,
        type: 'CLOCK_IN',
        source: 'SELF',
        occurred_at: new Date(Date.now() - 60_000),
      },
    });
    const board = await ok(ctx.api().get('/api/workshop/resources'));
    expect(JSON.stringify(board.body)).toContain('"presenceStatus":"PRESENT"');

    // KPI reports, including per mechanic.
    const range = `siteId=${ctx.siteId}&from=${day(-30)}&to=${day(0)}`;
    await expectAllReadable(manager.bearer, [
      `/api/reports/workshop-kpis?${range}&groupBy=mechanic`,
      `/api/reports/workshop-kpis/mechanics?${range}`,
      `/api/reports/workshop-kpi-targets?siteId=${ctx.siteId}`,
      `/api/reports/workshop-kpi-person-report?${range}&employeeId=${mechanicId}`,
    ]);

    // Pick the part, finish the work and invoice the order.
    const location = (code: string, type: 'bin' | 'staging_tote') =>
      ctx.prisma.storageLocation.create({
        data: {
          tenant_id: ctx.tenantId,
          site_id: ctx.siteId,
          code: `${code}-${Date.now()}`,
          name: code,
          type,
        },
      });
    const bin = await location('BIN', 'bin');
    const tote = await location('TOTE', 'staging_tote');
    await ctx.prisma.inventoryStock.create({
      data: {
        tenant_id: ctx.tenantId,
        catalog_item_id: part.id,
        site_id: ctx.siteId,
        location_id: bin.id,
        quantity_on_hand: 1,
      },
    });
    await expectAllReadable(manager.bearer, ['/api/inventory/locations']);
    await ok(
      ctx
        .api()
        .post(`/api/workshop/orders/${orderId}/pick-parts`)
        .send({
          destinationLocationId: tote.id,
          items: [
            {
              workshopTaskLineItemId: lines[0].id,
              quantity: 1,
              sourceLocationId: bin.id,
            },
          ],
        }),
    );
    await ok(
      ctx
        .api()
        .post(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items/${lines[0].id}/issue`,
        )
        .send({}),
    );
    await ok(
      ctx
        .api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
        .send({ status: 'DONE', estimateOverrideReason: 'Freigabe erfasst' }),
    );
    const drafts = await ok(
      ctx.api().post('/api/invoices/drafts').send({ workshopOrderId: orderId }),
    );
    const invoiceId = (drafts.body.invoices?.[0] ?? drafts.body).id as string;
    await ok(ctx.api().get(`/api/sales/invoices/${invoiceId}`));
    await ok(ctx.api().patch(`/api/invoices/${invoiceId}/issue`));
    await ok(ctx.api().get(`/api/sales/invoices/${invoiceId}`));
  });

  it('WORKSHOP_MANAGER changes no company settings', async () => {
    const manager = await ctx.templateMember('WORKSHOP_MANAGER');
    const send = (req: request.Test) => ctx.as(manager.bearer, req);
    const workshopSettings = await expectOk(
      ctx.as(ctx.admin, ctx.api().get('/api/workshop/settings')),
    );
    await send(
      ctx.api().put('/api/workshop/settings').send(workshopSettings.body),
    ).expect(403);
    const attendanceRules = await expectOk(
      ctx.as(ctx.admin, ctx.api().get('/api/hr/attendance/rules')),
    );
    await send(
      ctx
        .api()
        .put('/api/hr/attendance/rules')
        .send(attendanceRules.body.rules),
    ).expect(403);
  });

  it('MANAGEMENT reads every report and list', async () => {
    const management = await ctx.templateMember('MANAGEMENT');
    const { customerId, vehicleId } = await seedCustomerAndVehicle('mgmt');
    const employeeId = await seedEmployee('Mechanik Drei', 'MECHANIC');
    const legalEntity = await ctx.prisma.legalEntity.findFirstOrThrow();
    // Feature switches, so the screens behind them answer.
    await ctx.basePrisma.tenant.update({
      where: { id: ctx.tenantId },
      data: {
        online_booking_enabled: true,
      },
    });
    const switches = {
      bank_reconciliation_enabled: true,
      dunning_enabled: true,
    };
    await ctx.prisma.financeSettings.upsert({
      where: { tenant_id: ctx.tenantId },
      create: {
        tenant_id: ctx.tenantId,
        workshop_order_prefix: 'WO',
        ...switches,
      },
      update: switches,
    });
    const range = `from=${day(-30)}&to=${day(0)}`;

    await expectAllReadable(management.bearer, [
      // Reports.
      `/api/finance/revenue-report?${range}`,
      '/api/finance/gross-profit?range=ytd',
      '/api/finance/dashboard-revenue',
      `/api/finance/payment-journal?${range}`,
      `/api/finance/payment-journal/summary?${range}`,
      `/api/finance/payment-journal/export.csv?${range}`,
      `/api/finance/recapitulative-statement?fromMonth=${day(-30).slice(0, 7)}&toMonth=${day(0).slice(0, 7)}`,
      `/api/reports/workshop-kpis?siteId=${ctx.siteId}&${range}&groupBy=mechanic`,
      `/api/reports/workshop-kpis/mechanics?siteId=${ctx.siteId}&${range}`,
      `/api/reports/workshop-kpi-person-report?siteId=${ctx.siteId}&${range}&employeeId=${employeeId}`,
      `/api/reports/workshop-kpi-targets?siteId=${ctx.siteId}`,
      '/api/inventory-value',
      `/api/vehicle-stock/reports/margin?${range}`,
      `/api/vehicle-stock/reports/margin-vat-corrections?${range}`,
      '/api/vehicle-stock/reports/stock-age',
      `/api/hr/attendance?${range}`,
      `/api/hr/attendance/calendar?${range}`,
      `/api/hr/attendance/day-totals?${range}`,
      `/api/hr/attendance/summary?employeeId=${employeeId}&day=${day(0)}`,
      '/api/hr/attendance/report-context',
      `/api/hr/attendance/hints?${range}`,
      `/api/hr/attendance/home-sites?day=${day(0)}`,
      '/api/hr/leave',
      // Receivables, payables, documents.
      '/api/finance/receivables',
      '/api/finance/receivables/summary',
      '/api/finance/receivables/customers',
      '/api/finance/receivables/advances',
      '/api/finance/receivables/deposits',
      '/api/finance/receivables/export.csv',
      '/api/finance/dunning/due-summary',
      '/api/finance/dunning/settings',
      '/api/finance/legacy-open-items',
      '/api/finance/accounting-exports',
      `/api/finance/accounting-export-readiness?legalEntityId=${legalEntity.id}&dateFrom=${day(0).slice(0, 4)}-01-01&dateTo=${day(0)}`,
      '/api/bank-reconciliation/transactions',
      '/api/bank-reconciliation/transactions/summary',
      '/api/vendors/payables',
      '/api/vehicle-purchase-payables',
      '/api/purchase-invoices',
      '/api/purchase-invoices/summary',
      '/api/purchase-orders',
      '/api/vendor-credit-notes',
      '/api/credit-notes',
      '/api/credit-note-requests',
      '/api/sales/invoices',
      '/api/sales-orders',
      // Dashboard and other list screens.
      '/api/workshop/orders',
      `/api/workshop/planner?from=${day(0)}&to=${day(6)}`,
      '/api/workshop/board/active',
      '/api/workshop/estimates',
      '/api/workshop/warranty-claims',
      '/api/workshop/loaner-bookings',
      '/api/online-booking/requests',
      '/api/vehicle-stock',
      '/api/vehicle-orders',
      '/api/vehicle-purchases',
      '/api/vehicles',
      `/api/vehicles/${vehicleId}`,
      '/api/customers',
      `/api/customers/${customerId}`,
      '/api/inventory',
      '/api/inventory-counts',
      '/api/stock-transfers',
      '/api/tyre-sets',
      '/api/vendors',
      '/api/employees',
      '/api/legal-entities',
      '/api/sites',
      '/api/bays',
      '/api/search?q=Musterfrau',
    ]);
  });

  it('MANAGEMENT changes nothing', async () => {
    const management = await ctx.templateMember('MANAGEMENT');
    const { customerId } = await seedCustomerAndVehicle('mgmt-writes');
    const writes: [string, () => request.Test][] = [
      ['customer', () => ctx.api().post('/api/customers').send({})],
      ['customer edit', () => ctx.api().patch(`/api/customers/${customerId}`)],
      ['vehicle', () => ctx.api().post('/api/vehicles').send({})],
      ['workshop order', () => ctx.api().post('/api/workshop/orders').send({})],
      ['board', () => ctx.api().patch('/api/workshop/board/assign').send({})],
      ['invoice draft', () => ctx.api().post('/api/invoices/drafts').send({})],
      ['sales order', () => ctx.api().post('/api/sales-orders').send({})],
      ['purchase order', () => ctx.api().post('/api/purchase-orders').send({})],
      ['stock item', () => ctx.api().post('/api/inventory').send({})],
      [
        'vehicle purchase',
        () => ctx.api().post('/api/vehicle-purchases').send({}),
      ],
      ['leave', () => ctx.api().post('/api/hr/leave').send({})],
      ['attendance', () => ctx.api().post('/api/hr/attendance').send({})],
      ['vendor', () => ctx.api().post('/api/vendors').send({})],
      [
        'company settings',
        () => ctx.api().put('/api/workshop/settings').send({}),
      ],
      ['role', () => ctx.api().post('/api/tenant-roles').send({})],
    ];
    for (const [label, write] of writes) {
      const response = await ctx.as(management.bearer, write());
      expect([label, response.status]).toEqual([label, 403]);
    }
  });
});
