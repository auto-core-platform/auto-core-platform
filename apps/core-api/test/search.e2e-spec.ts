import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import {
  SEARCH_PROVIDERS,
  type SearchProvider,
  type SearchResultType,
} from '../src/search/search.types.js';
import { grantDemoSignIn } from './helpers/demo-sign-in-grant.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

type Group = {
  type: string;
  results: Array<Record<string, any>>;
  error?: string;
};

const SUFFIX = `${Date.now()}`.slice(-6);
const VIN = 'SRCHVN00000000001';
const PLATE = 'W 7777 SX';
const PLATE_NORMALIZED = 'W7777SX';

/**
 * AUT-662 GET /api/search: one hit per type, tenant isolation, role split and
 * the site rule. All fixtures are synthetic.
 */
describe('Global search (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let systemPrisma: SystemPrismaService;
  let authService: AuthService;
  let cleanupDemoGrant: (() => Promise<void>) | undefined;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let prismaA: PrismaService;
  let mainSiteId: string;
  let branchSiteId: string;
  let foreignSiteId: string;
  let adminToken: string;
  let ownerToken: string;
  let techToken: string;
  let salesToken: string;
  let demoToken: string;
  let tenantBToken: string;
  let providers: SearchProvider[];
  const ids: Record<string, string> = {};
  const umlautIds: Partial<Record<SearchResultType, string>> = {};

  async function search(token: string, query: Record<string, string | number>) {
    return request(app.getHttpServer())
      .get('/api/search')
      .set('Authorization', `Bearer ${token}`)
      .query(query);
  }

  async function groupsFor(
    token: string,
    q: string,
    extra: Record<string, string | number> = {},
  ): Promise<Group[]> {
    const res = await search(token, { q, ...extra });
    expect(res.status).toBe(200);
    return res.body.groups as Group[];
  }

  async function createMember(
    role: 'OWNER' | 'TECH' | 'SALES' | 'DEMO',
    label: string,
    name?: { firstName: string; lastName: string },
  ) {
    return runWithTenantContext(tenantA.tenantId, async () => {
      const firebaseUid = `e2e-search-${label}-${SUFFIX}`;
      const user = await basePrisma.user.create({
        data: {
          firebaseUid,
          email: `${firebaseUid}@example.test`,
          ...(name ?? {}),
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId: tenantA.tenantId,
        userId: user.id,
        role,
      });
      const member = await basePrisma.tenantMember.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, user_id: user.id },
        select: { id: true },
      });
      await basePrisma.siteMembership.create({
        data: {
          tenant_id: tenantA.tenantId,
          user_id: user.id,
          site_id: mainSiteId,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: mainSiteId },
      });
      const token = createTestAuthToken(authService, tenantA, {
        sub: firebaseUid,
        email: user.email,
        role,
      });
      return { token, memberId: member.id };
    });
  }

  async function createSite(code: string, withAdminMembership: boolean) {
    const legalEntity = await prismaA.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
      select: { id: true },
    });
    const site = await prismaA.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: legalEntity.id,
        code,
        name: `Search ${code} ${SUFFIX}`,
        is_active: true,
      },
    });
    if (withAdminMembership) {
      const admin = await basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: tenantA.firebaseUid },
        select: { id: true },
      });
      await prismaA.siteMembership.create({
        data: {
          tenant_id: tenantA.tenantId,
          user_id: admin.id,
          site_id: site.id,
          is_active: true,
        },
      });
    }
    return site.id;
  }

  async function createOrder(
    siteId: string,
    orderNumber: string,
    customerId: string,
    vehicleId: string,
  ) {
    const order = await prismaA.workshopOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: siteId,
        order_number: orderNumber,
        customer_id: customerId,
        vehicle_id: vehicleId,
        odometer: 1000,
        fuel_level: 50,
        status: 'INTAKE',
      },
    });
    return order.id;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    systemPrisma = app.get<SystemPrismaService>(SystemPrismaService);
    authService = app.get<AuthService>(AuthService);
    providers = app.get<SearchProvider[]>(SEARCH_PROVIDERS);

    tenantA = await createTestTenant(basePrisma, 'search-a');
    tenantB = await createTestTenant(basePrisma, 'search-b');
    prismaA = createTenantAwarePrisma(basePrisma, tenantA.tenantId);
    mainSiteId = await resolveTestMainSiteId(basePrisma, tenantA.tenantId);
    branchSiteId = await createSite('BRANCH', true);
    foreignSiteId = await createSite('FOREIGN', false);

    adminToken = createTestAuthToken(authService, tenantA);
    tenantBToken = createTestAuthToken(authService, tenantB);
    ownerToken = (await createMember('OWNER', 'owner')).token;
    techToken = (await createMember('TECH', 'tech')).token;
    const salesMember = await createMember('SALES', 'sales', {
      firstName: 'Searchable',
      lastName: `User${SUFFIX}`,
    });
    salesToken = salesMember.token;
    ids.user = salesMember.memberId;
    const demoMember = await createMember('DEMO', 'demo', {
      firstName: 'Demo',
      lastName: `Müller${SUFFIX}`,
    });
    cleanupDemoGrant = await grantDemoSignIn(
      systemPrisma,
      basePrisma,
      `e2e-search-demo-${SUFFIX}`,
    );
    demoToken = demoMember.token;
    umlautIds.user = demoMember.memberId;

    const legalEntity = await prismaA.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
      select: { id: true },
    });

    const customer = await prismaA.customer.create({
      data: {
        tenant_id: tenantA.tenantId,
        first_name: 'Hubertus',
        last_name: `Searchable${SUFFIX}`,
        email: `hubertus.${SUFFIX}@searchable.example.test`,
        phone: `+43 660 ${SUFFIX}`,
        type: 'PRIVATE',
      },
    });
    ids.customer = customer.id;

    const vehicle = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: 'Searchmake',
        model: 'Probe',
        year: 2020,
        vin: VIN,
        plate: PLATE,
        plate_normalized: PLATE_NORMALIZED,
        customer_id: customer.id,
      },
    });
    ids.vehicle = vehicle.id;

    const importJob = await prismaA.importJob.create({
      data: {
        tenant_id: tenantA.tenantId,
        entity_type: 'CUSTOMER',
        source_system: 'incadea',
        file_name: 'search-e2e.csv',
        file_sha256: `sha-${SUFFIX}`,
        status: 'APPLIED',
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    await prismaA.externalIdMapping.create({
      data: {
        tenant_id: tenantA.tenantId,
        entity_type: 'CUSTOMER',
        source_system: 'incadea',
        external_id: `INC-C-${SUFFIX}`,
        entity_id: customer.id,
        first_seen_import_job_id: importJob.id,
      },
    });
    await prismaA.externalIdMapping.create({
      data: {
        tenant_id: tenantA.tenantId,
        entity_type: 'VEHICLE',
        source_system: 'incadea',
        external_id: `INC-V-${SUFFIX}`,
        entity_id: vehicle.id,
        first_seen_import_job_id: importJob.id,
      },
    });

    const stock = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: 'Stockmake',
        model: `Lot${SUFFIX}`,
        year: 2022,
        plate: 'G 123 SK',
        plate_normalized: 'G123SK',
        inventory_role: 'USED',
        stock_status: 'IN_STOCK',
        site_id: mainSiteId,
      },
    });
    ids.stock = stock.id;

    const tyreVehicle = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: 'Tyremake',
        model: 'Tourer',
        year: 2023,
        plate: 'W-1130QA',
        plate_normalized: 'W1130QA',
        customer_id: customer.id,
      },
    });
    const tyreLocation = await prismaA.storageLocation.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        code: `TR-${SUFFIX}`,
        name: `Tyre Rack ${SUFFIX}`,
        type: 'shelf',
      },
    });
    const tyreSetIdsMain: string[] = [];
    for (const [idx, label] of [
      `Winterräder T-1130QA ${SUFFIX}`,
      `Sommerräder T-1130QA ${SUFFIX}`,
      `Ganzjahresräder T-1130QA ${SUFFIX}`,
    ].entries()) {
      const ts = await prismaA.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantA.tenantId,
          site_id: mainSiteId,
          customer_id: customer.id,
          vehicle_id: tyreVehicle.id,
          location_id: idx === 0 ? tyreLocation.id : null,
          bin_label: idx === 0 ? 'A3' : null,
          label,
          season: idx === 0 ? 'WINTER' : idx === 1 ? 'SUMMER' : 'ALL_SEASON',
          status: idx === 0 ? 'IN_STORAGE' : 'ON_VEHICLE',
        },
      });
      tyreSetIdsMain.push(ts.id);
    }
    ids.tyreSet = tyreSetIdsMain[0];
    ids.tyreSetMainAll = tyreSetIdsMain.join(',');
    const foreignTyreSet = await prismaA.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantA.tenantId,
        site_id: foreignSiteId,
        customer_id: customer.id,
        vehicle_id: tyreVehicle.id,
        label: `Fremdstandort T-1130QA ${SUFFIX}`,
        season: 'WINTER',
        status: 'IN_STORAGE',
      },
    });
    ids.tyreSetForeign = foreignTyreSet.id;

    ids.orderMain = await createOrder(
      mainSiteId,
      `WO-SRCH-${SUFFIX}-1`,
      customer.id,
      vehicle.id,
    );
    ids.orderBranch = await createOrder(
      branchSiteId,
      `WO-SRCH-${SUFFIX}-2`,
      customer.id,
      vehicle.id,
    );
    ids.orderForeign = await createOrder(
      foreignSiteId,
      `WO-SRCH-${SUFFIX}-3`,
      customer.id,
      vehicle.id,
    );

    const appointment = await prismaA.workshopOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        order_number: `WO-APP-${SUFFIX}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        odometer: 1000,
        fuel_level: 50,
        status: 'SCHEDULED',
        scheduled_start_at: new Date('2026-10-25T10:00:00.000Z'),
      },
    });
    ids.appointment = appointment.id;

    await prismaA.tenant.update({
      where: { id: tenantA.tenantId },
      data: { online_booking_enabled: true },
    });
    const bookingType = await prismaA.workshopAppointmentType.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: `Online ${SUFFIX}`,
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    const bookingRequest = (
      name: string,
      status: 'HELD' | 'ACCEPTED',
      holdOffsetMs: number,
      siteId: string = mainSiteId,
    ) =>
      prismaA.workshopBookingRequest.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: siteId,
          status,
          appointment_type_id: bookingType.id,
          customer_name: name,
          email: `${name.replace(/\s+/g, '.')}@online.example.test`,
          email_normalized: `${name.replace(/\s+/g, '.').toLowerCase()}@online.example.test`,
          plate: 'IL-4WD1',
          plate_normalized: 'IL4WD1',
          scheduled_start_at: new Date(Date.now() + 2 * 86_400_000),
          scheduled_end_at: new Date(Date.now() + 2 * 86_400_000 + 3_600_000),
          hold_expires_at: new Date(Date.now() + holdOffsetMs),
          pending_expires_at: new Date(Date.now() + 86_400_000),
        },
      });
    ids.booking_request = (
      await bookingRequest(`Onlineheld${SUFFIX} Anna`, 'HELD', 86_400_000)
    ).id;
    await bookingRequest(`Onlineexpired${SUFFIX} Anna`, 'HELD', -60_000);
    await bookingRequest(`Onlinedone${SUFFIX} Anna`, 'ACCEPTED', 86_400_000);
    await bookingRequest(
      `Onlineother${SUFFIX} Anna`,
      'HELD',
      86_400_000,
      branchSiteId,
    );

    // AUT-2679: realistic numbers (PREFIX-YYYY-NNNNNN) found without their prefix.
    ids.orderYear = await createOrder(
      mainSiteId,
      `WO-2026-${SUFFIX}`,
      customer.id,
      vehicle.id,
    );
    const yearEstimate = await prismaA.workshopEstimate.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        workshop_order_id: ids.orderYear,
        estimate_number: `KV-2026-${SUFFIX}`,
        year: 2026,
      },
    });
    ids.estimateYear = yearEstimate.id;

    const estimate = await prismaA.workshopEstimate.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        workshop_order_id: ids.orderMain,
        estimate_number: `KV-SRCH-${SUFFIX}`,
        year: 2026,
      },
    });
    ids.estimate = estimate.id;

    const salesOrder = await prismaA.salesOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        order_number: `SO-SRCH-${SUFFIX}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        total_amount: 100,
      },
    });
    ids.sales_order = salesOrder.id;

    const vehicleSale = await prismaA.vehicleSale.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        sale_number: `VS-SRCH-${SUFFIX}`,
        vehicle_id: stock.id,
        customer_id: customer.id,
        sale_price: 15000,
      },
    });
    ids.vehicle_sale = vehicleSale.id;

    const invoice = await prismaA.invoice.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        customer_id: customer.id,
        invoice_number: `RE-SRCH-${SUFFIX}`,
        status: 'ISSUED',
        due_date: new Date(),
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
      },
    });
    ids.invoice = invoice.id;

    const draftInvoice = await prismaA.invoice.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        customer_id: customer.id,
        status: 'DRAFT',
        due_date: new Date(),
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
      },
    });
    ids.draftInvoice = draftInvoice.id;

    // No vehicle_id: the plate is only reachable through the workshop order.
    const orderInvoice = await prismaA.invoice.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        customer_id: customer.id,
        workshop_order_id: ids.orderMain,
        invoice_number: `RE-ORD-${SUFFIX}`,
        status: 'ISSUED',
        due_date: new Date(),
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
      },
    });
    ids.orderInvoice = orderInvoice.id;

    const creditNote = await prismaA.creditNote.create({
      data: {
        tenant_id: tenantA.tenantId,
        original_invoice_id: invoice.id,
        site_id: mainSiteId,
        legal_entity_id: legalEntity.id,
        status: 'FINALIZED',
        credit_number: `GS-SRCH-${SUFFIX}`,
        date: new Date(),
        reason: 'Search test credit',
      },
    });
    ids.credit_note = creditNote.id;

    const yearCreditNote = await prismaA.creditNote.create({
      data: {
        tenant_id: tenantA.tenantId,
        original_invoice_id: invoice.id,
        site_id: mainSiteId,
        legal_entity_id: legalEntity.id,
        status: 'FINALIZED',
        credit_number: `GS-2026-${SUFFIX}`,
        date: new Date(),
        reason: 'Search test credit year',
      },
    });
    ids.creditYear = yearCreditNote.id;

    const part = await prismaA.catalogItem.create({
      data: {
        tenant_id: tenantA.tenantId,
        sku: `SRCH-PAD-${SUFFIX}`,
        name: `Searchable${SUFFIX} Brake Pad`,
        retail_price: 10,
      },
    });
    ids.part = part.id;

    const laborOp = await prismaA.laborOperation.create({
      data: {
        tenant_id: tenantA.tenantId,
        code: `AW-SRCH-${SUFFIX}`,
        description: `Searchable Inspection ${SUFFIX}`,
        standard_aw: 1,
        hourly_rate: 120,
      },
    });
    ids.labor_operation = laborOp.id;

    const vendor = await prismaA.vendor.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: `Searchable Vendor ${SUFFIX}`,
        email: `vendor.${SUFFIX}@searchable.example.test`,
        account_number: `VND-${SUFFIX}`,
      },
    });
    ids.vendor = vendor.id;

    const purchaseOrder = await prismaA.purchaseOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        vendor_id: vendor.id,
        order_number: `PO-SRCH-${SUFFIX}`,
      },
    });
    ids.purchase_order = purchaseOrder.id;

    const yearPurchaseOrder = await prismaA.purchaseOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        vendor_id: vendor.id,
        order_number: `PO-2026-${SUFFIX}`,
      },
    });
    ids.purchaseOrderYear = yearPurchaseOrder.id;

    const purchaseInvoice = await prismaA.purchaseInvoice.create({
      data: {
        tenant_id: tenantA.tenantId,
        vendor_id: vendor.id,
        invoice_number: `ER-SRCH-${SUFFIX}`,
        vendor_invoice_number: `VINV-${SUFFIX}`,
        invoice_date: new Date(),
        due_date: new Date(),
        total_amount: 250,
      },
    });
    ids.purchase_invoice = purchaseInvoice.id;

    const requester = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenantA.firebaseUid },
      select: { id: true },
    });
    const stockTransfer = await prismaA.stockTransfer.create({
      data: {
        tenant_id: tenantA.tenantId,
        transfer_number: `TR-SRCH-${SUFFIX}`,
        from_site_id: mainSiteId,
        to_site_id: branchSiteId,
        requested_by_user_id: requester.id,
      },
    });
    ids.stock_transfer = stockTransfer.id;

    const inventoryCount = await prismaA.inventoryCount.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        count_number: `IV-SRCH-${SUFFIX}`,
        scope: 'WAREHOUSE',
        effective_date: new Date(),
      },
    });
    ids.inventory_count = inventoryCount.id;

    await prismaA.vehicleNotice.create({
      data: {
        tenant_id: tenantA.tenantId,
        vehicle_id: ids.vehicle,
        type: 'RECALL',
        title: 'Airbag',
        external_ref: `UIA-RC-${SUFFIX}`,
      },
    });
    ids.vehicle_notice = `UIA-RC-${SUFFIX}`;

    const source = { tenant_id: tenantA.tenantId, source_system: 'synthetic' };
    const legacyImportJob = await prismaA.importJob.create({
      data: {
        ...source,
        entity_type: 'LEGACY_OPEN_ITEM',
        file_name: 'legacy.csv',
        file_sha256: '0'.repeat(64),
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    const legacyItem = async (
      status: 'APPLIED' | 'DRAFT',
      docNo: string,
      remaining = 120,
    ): Promise<string> => {
      const run = await prismaA.migrationRun.create({
        data: {
          ...source,
          legal_entity_id: legalEntity.id,
          name: `Synthetic ${docNo}`,
          status,
          cutover_date: new Date(),
          manifest_json: {},
          manifest_sha256: '0'.repeat(64),
        },
      });
      const doc = await prismaA.legacyDocument.create({
        data: {
          ...source,
          external_id: docNo,
          migration_run_id: run.id,
          import_job_id: legacyImportJob.id,
          doc_type: 'OPEN_ITEM',
          origin: 'PRIOR_SYSTEM',
          doc_no: docNo,
          doc_date: new Date(),
          currency: 'EUR',
          net_total: 100,
          vat_total: 20,
          gross_total: 120,
          remaining_amount: remaining,
          payload_json: {},
          payload_sha256: '0'.repeat(64),
          retain_until: new Date(),
        },
      });
      return doc.id;
    };
    ids.legacy_open_item = await legacyItem('APPLIED', `OP-SRCH-${SUFFIX}`);
    ids.legacy_draft = await legacyItem('DRAFT', `OP-DRAFT-${SUFFIX}`);
    ids.legacy_settled = await legacyItem('APPLIED', `OP-SETL-${SUFFIX}`, 0);

    const employee = await prismaA.employee.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: `Searchable Mechanic ${SUFFIX}`,
        role: 'MECHANIC',
      },
    });
    ids.employee = employee.id;

    const techUser = await prismaA.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-search-tech-${SUFFIX}` },
      select: { id: true },
    });
    const existingTechEmployee = await prismaA.employee.findFirst({
      where: { tenant_id: tenantA.tenantId, user_id: techUser.id },
      select: { id: true },
    });
    const techEmployee = existingTechEmployee
      ? await prismaA.employee.update({
          where: { id: existingTechEmployee.id },
          data: { role: 'MECHANIC', is_active: true },
        })
      : await prismaA.employee.create({
          data: {
            tenant_id: tenantA.tenantId,
            user_id: techUser.id,
            name: `Tech Mechanic ${SUFFIX}`,
            role: 'MECHANIC',
          },
        });
    const ownTask = await prismaA.workshopTask.create({
      data: {
        tenant_id: tenantA.tenantId,
        workshop_order_id: ids.orderMain,
        title: `Ölservice ${SUFFIX}`,
        mechanic_id: techEmployee.id,
      },
    });
    ids.mechanic_task = ownTask.id;
    await prismaA.workshopTask.create({
      data: {
        tenant_id: tenantA.tenantId,
        workshop_order_id: ids.orderMain,
        title: `Ölservice fremd ${SUFFIX}`,
        mechanic_id: employee.id,
      },
    });
    // Task without its own mechanic: ownership falls back to the order's mechanic (ADR-0014 §2.2).
    for (const [suffix, mechanicId, key] of [
      ['fremd', employee.id, 'taskOtherMechanicOrder'],
      ['eigen', techEmployee.id, 'taskOwnMechanicOrder'],
    ] as const) {
      const orderId = await createOrder(
        mainSiteId,
        `WO-MECH-${SUFFIX}-M${suffix}`,
        customer.id,
        vehicle.id,
      );
      await prismaA.workshopOrder.update({
        where: { id: orderId },
        data: { mechanic_id: mechanicId },
      });
      const task = await prismaA.workshopTask.create({
        data: {
          tenant_id: tenantA.tenantId,
          workshop_order_id: orderId,
          title: `Ölservice Auftrag ${suffix} ${SUFFIX}`,
          mechanic_id: null,
        },
      });
      ids[key] = task.id;
    }

    const extraLegalEntity = await prismaA.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: `Searchable Autohaus ${SUFFIX}`,
        country_iso: 'AT',
        tax_number: `ATU${SUFFIX}`,
        registration_number: `FN${SUFFIX}`,
      },
    });
    ids.legal_entity = extraLegalEntity.id;

    const extraSite = await prismaA.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: extraLegalEntity.id,
        code: `S${SUFFIX}`,
        name: `Searchable Standort ${SUFFIX}`,
        is_active: true,
      },
    });
    ids.site = extraSite.id;

    const umlautCustomer = await prismaA.customer.create({
      data: {
        tenant_id: tenantA.tenantId,
        first_name: 'Österreich',
        last_name: `Müller${SUFFIX}`,
        company_name: `Straße${SUFFIX} GmbH`,
        type: 'PRIVATE',
      },
    });
    umlautIds.customer = umlautCustomer.id;

    const umlautVehicle = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: `Müller${SUFFIX}`,
        model: 'Ärger',
        year: 2021,
        plate: `MUE${SUFFIX}`,
        plate_normalized: `MUE${SUFFIX}`,
        customer_id: umlautCustomer.id,
      },
    });
    umlautIds.vehicle = umlautVehicle.id;

    const umlautStock = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: 'Stock',
        model: `Müller${SUFFIX}`,
        year: 2022,
        plate: `STM${SUFFIX}`,
        plate_normalized: `STM${SUFFIX}`,
        inventory_role: 'USED',
        stock_status: 'IN_STOCK',
        site_id: mainSiteId,
      },
    });
    umlautIds.stock_vehicle = umlautStock.id;

    const umlautTyreSet = await prismaA.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        customer_id: umlautCustomer.id,
        vehicle_id: umlautVehicle.id,
        label: `Müller${SUFFIX}`,
        season: 'WINTER',
        status: 'IN_STORAGE',
      },
    });
    umlautIds.tyre_set = umlautTyreSet.id;

    umlautIds.workshop_order = await createOrder(
      mainSiteId,
      `WO-UML-${SUFFIX}`,
      umlautCustomer.id,
      umlautVehicle.id,
    );

    const umlautAppointment = await prismaA.workshopOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        order_number: `WO-UAPP-${SUFFIX}`,
        customer_id: umlautCustomer.id,
        vehicle_id: umlautVehicle.id,
        odometer: 1000,
        fuel_level: 50,
        status: 'SCHEDULED',
        scheduled_start_at: new Date('2026-10-25T11:00:00.000Z'),
      },
    });
    umlautIds.appointment = umlautAppointment.id;

    umlautIds.booking_request = (
      await bookingRequest(`Müller${SUFFIX} Anna`, 'HELD', 86_400_000)
    ).id;

    const umlautEstimate = await prismaA.workshopEstimate.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        workshop_order_id: umlautIds.workshop_order,
        estimate_number: `KV-UML-${SUFFIX}`,
        year: 2026,
      },
    });
    umlautIds.estimate = umlautEstimate.id;

    const umlautSalesOrder = await prismaA.salesOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        order_number: `SO-UML-${SUFFIX}`,
        customer_id: umlautCustomer.id,
        total_amount: 50,
      },
    });
    umlautIds.sales_order = umlautSalesOrder.id;

    const umlautVehicleSale = await prismaA.vehicleSale.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        sale_number: `VS-UML-${SUFFIX}`,
        vehicle_id: umlautStock.id,
        customer_id: umlautCustomer.id,
        sale_price: 12000,
      },
    });
    umlautIds.vehicle_sale = umlautVehicleSale.id;

    const umlautInvoice = await prismaA.invoice.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        customer_id: umlautCustomer.id,
        invoice_number: `RE-UML-${SUFFIX}`,
        status: 'ISSUED',
        due_date: new Date(),
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
      },
    });
    umlautIds.invoice = umlautInvoice.id;

    const umlautCreditNote = await prismaA.creditNote.create({
      data: {
        tenant_id: tenantA.tenantId,
        original_invoice_id: umlautInvoice.id,
        site_id: mainSiteId,
        legal_entity_id: legalEntity.id,
        status: 'FINALIZED',
        credit_number: `GS-UML-${SUFFIX}`,
        date: new Date(),
        reason: 'Umlaut credit',
      },
    });
    umlautIds.credit_note = umlautCreditNote.id;

    const umlautPart = await prismaA.catalogItem.create({
      data: {
        tenant_id: tenantA.tenantId,
        sku: `UML-PART-${SUFFIX}`,
        name: `Müller${SUFFIX} Filter`,
        retail_price: 15,
      },
    });
    umlautIds.part = umlautPart.id;

    const umlautLabor = await prismaA.laborOperation.create({
      data: {
        tenant_id: tenantA.tenantId,
        code: `AW-UML-${SUFFIX}`,
        description: `Müller${SUFFIX} Ölwechsel`,
        standard_aw: 1,
        hourly_rate: 100,
      },
    });
    umlautIds.labor_operation = umlautLabor.id;

    const umlautVendor = await prismaA.vendor.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: `Müller${SUFFIX} Teile GmbH`,
        email: `mueller.${SUFFIX}@example.test`,
        account_number: `UMV-${SUFFIX}`,
      },
    });
    umlautIds.vendor = umlautVendor.id;

    const umlautPo = await prismaA.purchaseOrder.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        vendor_id: umlautVendor.id,
        order_number: `PO-UML-${SUFFIX}`,
      },
    });
    umlautIds.purchase_order = umlautPo.id;

    const umlautPi = await prismaA.purchaseInvoice.create({
      data: {
        tenant_id: tenantA.tenantId,
        vendor_id: umlautVendor.id,
        invoice_number: `ER-UML-${SUFFIX}`,
        vendor_invoice_number: `UVI-${SUFFIX}`,
        invoice_date: new Date(),
        due_date: new Date(),
        total_amount: 100,
      },
    });
    umlautIds.purchase_invoice = umlautPi.id;

    const umlautEmp = await prismaA.employee.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: `Anna Müller${SUFFIX}`,
        role: 'MECHANIC',
      },
    });
    umlautIds.employee = umlautEmp.id;

    const umlautLe = await prismaA.legalEntity.create({
      data: {
        tenant_id: tenantA.tenantId,
        name: `Müller${SUFFIX} GmbH`,
        country_iso: 'AT',
      },
    });
    umlautIds.legal_entity = umlautLe.id;

    const umlautSite = await prismaA.site.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: umlautLe.id,
        code: `U${SUFFIX}`,
        name: `Standort Müller${SUFFIX}`,
        is_active: true,
      },
    });
    umlautIds.site = umlautSite.id;

    const umlautTransfer = await prismaA.stockTransfer.create({
      data: {
        tenant_id: tenantA.tenantId,
        transfer_number: `TR-UML-${SUFFIX}`,
        from_site_id: mainSiteId,
        to_site_id: umlautSite.id,
        requested_by_user_id: requester.id,
      },
    });
    umlautIds.stock_transfer = umlautTransfer.id;

    const umlautCount = await prismaA.inventoryCount.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: mainSiteId,
        count_number: `IV-UML-${SUFFIX}`,
        description: `Müller${SUFFIX} Lager`,
        scope: 'WAREHOUSE',
        effective_date: new Date(),
      },
    });
    umlautIds.inventory_count = umlautCount.id;

    await prismaA.vehicleNotice.create({
      data: {
        tenant_id: tenantA.tenantId,
        vehicle_id: umlautVehicle.id,
        type: 'CAMPAIGN',
        title: 'Umlaut campaign',
        external_ref: `Müller${SUFFIX}-RC`,
      },
    });
    umlautIds.vehicle_notice = `Müller${SUFFIX}-RC`;
    umlautIds.legacy_open_item = await legacyItem(
      'APPLIED',
      `Müller${SUFFIX}-OP`,
    );
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await cleanupDemoGrant?.();
      await cleanupTestTenantGraph(basePrisma, tenantA.tenantId);
      await cleanupTestTenantGraph(basePrisma, tenantB.tenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  describe('document numbers without prefix (AUT-2679)', () => {
    async function hitIds(q: string, type: string): Promise<string[]> {
      const groups = await groupsFor(adminToken, q, { types: type });
      return groups[0].results.map((r) => r.id);
    }

    it.each([`2026-${SUFFIX}`, `26-${SUFFIX}`, `WO ${SUFFIX}`])(
      'finds the workshop order by %s',
      async (q) => {
        expect(await hitIds(q, 'workshop_order')).toContain(ids.orderYear);
      },
    );

    it('finds estimate, credit note and purchase order by the number without prefix', async () => {
      const q = `2026-${SUFFIX}`;
      expect(await hitIds(q, 'estimate')).toContain(ids.estimateYear);
      expect(await hitIds(q, 'credit_note')).toContain(ids.creditYear);
      expect(await hitIds(q, 'purchase_order')).toContain(
        ids.purchaseOrderYear,
      );
    });

    it.each([
      ['estimate', `KV ${SUFFIX}`, 'estimateYear'],
      ['credit_note', `GS ${SUFFIX}`, 'creditYear'],
      ['purchase_order', `PO ${SUFFIX}`, 'purchaseOrderYear'],
      ['invoice', `RE ${SUFFIX}`, 'invoice'],
    ])('finds %s by the short form "%s"', async (type, q, idKey) => {
      expect(await hitIds(q, type)).toContain(ids[idKey]);
    });

    it('keeps finding vehicles by plate and customers by name', async () => {
      expect(await hitIds(PLATE, 'vehicle')).toContain(ids.vehicle);
      expect(await hitIds(`Searchable${SUFFIX}`, 'customer')).toContain(
        ids.customer,
      );
    });
  });

  describe('one hit per type', () => {
    it.each([
      ['customer', `Searchable${SUFFIX}`, 'customer', `/customers/`],
      ['vehicle', PLATE_NORMALIZED, 'vehicle', `/vehicles/`],
      ['stock_vehicle', `Lot${SUFFIX}`, 'stock', `/vehicle-stock/`],
      ['tyre_set', 'W-1130QA', 'tyreSet', `/workshop/tyre-storage/`],
      [
        'workshop_order',
        `WO-SRCH-${SUFFIX}-1`,
        'orderMain',
        `/workshop/orders/`,
      ],
      ['appointment', `WO-APP-${SUFFIX}`, 'appointment', `/workshop/orders/`],
      [
        'booking_request',
        `Onlineheld${SUFFIX}`,
        'booking_request',
        `/workshop/booking-requests?q=`,
      ],
      ['estimate', `KV-SRCH-${SUFFIX}`, 'estimate', `/workshop/orders/`],
      ['sales_order', `SO-SRCH-${SUFFIX}`, 'sales_order', `/sales-orders/`],
      [
        'vehicle_sale',
        `VS-SRCH-${SUFFIX}`,
        'vehicle_sale',
        `/vehicle-stock/sales/`,
      ],
      ['invoice', `RE-SRCH-${SUFFIX}`, 'invoice', `/sales/invoices/`],
      [
        'credit_note',
        `GS-SRCH-${SUFFIX}`,
        'credit_note',
        `/finance/credit-notes/`,
      ],
      [
        'legacy_open_item',
        `OP-SRCH-${SUFFIX}`,
        'legacy_open_item',
        `/finance/legacy-open-items?search=`,
      ],
      ['part', `SRCH-PAD-${SUFFIX}`, 'part', `/inventory/`],
      [
        'labor_operation',
        `AW-SRCH-${SUFFIX}`,
        'labor_operation',
        `/settings/labor`,
      ],
      ['vendor', `VND-${SUFFIX}`, 'vendor', `/vendors/`],
      [
        'purchase_order',
        `PO-SRCH-${SUFFIX}`,
        'purchase_order',
        `/purchase-orders/`,
      ],
      [
        'purchase_invoice',
        `ER-SRCH-${SUFFIX}`,
        'purchase_invoice',
        `/purchase-bills/`,
      ],
      [
        'stock_transfer',
        `TR-SRCH-${SUFFIX}`,
        'stock_transfer',
        `/stock-transfers/`,
      ],
      [
        'inventory_count',
        `IV-SRCH-${SUFFIX}`,
        'inventory_count',
        `/inventory-counts/`,
      ],
      [
        'vehicle_notice',
        `uia-rc-${SUFFIX}`.toLowerCase(),
        'vehicle_notice',
        `/vehicles/open-campaigns?code=`,
      ],
      [
        'employee',
        `Searchable Mechanic ${SUFFIX}`,
        'employee',
        `/hr/employees`,
      ],
      ['user', `User${SUFFIX}`, 'user', `/settings/team`],
      [
        'legal_entity',
        `ATU${SUFFIX}`,
        'legal_entity',
        `/settings/legal-entities`,
      ],
      ['site', `Searchable Standort ${SUFFIX}`, 'site', `/settings/sites`],
    ])('%s is found by %s', async (type, q, idKey, hrefPrefix) => {
      const groups = await groupsFor(adminToken, q);
      const group = groups.find((g) => g.type === type)!;
      expect(group.error).toBeUndefined();
      const hit = group.results.find((r) => r.id === ids[idKey]);
      expect(hit).toMatchObject({ type });
      expect(hit!.href.startsWith(hrefPrefix)).toBe(true);
      expect(hit!.score).toBeGreaterThan(0);
    });

    it('finds an open online request by plate, email and name but not an expired or accepted one', async () => {
      for (const q of ['IL-4WD1', 'il4wd1', `onlineheld${SUFFIX}`]) {
        const groups = await groupsFor(adminToken, q, {
          types: 'booking_request',
        });
        const titles = groups[0].results.map((r) => r.title);
        expect(titles).toContain(`Onlineheld${SUFFIX} Anna`);
        expect(titles).not.toContain(`Onlineexpired${SUFFIX} Anna`);
        expect(titles).not.toContain(`Onlinedone${SUFFIX} Anna`);
        // The page lists the active site only: a request of another site is no hit.
        expect(titles).not.toContain(`Onlineother${SUFFIX} Anna`);
      }
      const byEmail = await groupsFor(
        adminToken,
        `Onlineheld${SUFFIX}.Anna@online.example.test`,
        { types: 'booking_request' },
      );
      expect(byEmail[0].results.map((r) => r.id)).toEqual([
        ids.booking_request,
      ]);
    });

    it('finds a legacy open item by prefix, not by substring, and skips items of a run that is not applied', async () => {
      const prefix = await groupsFor(adminToken, `OP-SRCH-`, {
        types: 'legacy_open_item',
      });
      expect(prefix[0].results.map((r) => r.id)).toContain(
        ids.legacy_open_item,
      );
      const inner = await groupsFor(adminToken, `SRCH-${SUFFIX}`, {
        types: 'legacy_open_item',
      });
      expect(inner[0].results).toEqual([]);
      const draft = await groupsFor(adminToken, `OP-DRAFT-${SUFFIX}`, {
        types: 'legacy_open_item',
      });
      expect(draft[0].results).toEqual([]);
    });

    it.each([
      [
        `OP-SRCH-${SUFFIX}`,
        `/finance/legacy-open-items?search=OP-SRCH-${SUFFIX}`,
      ],
      [
        `OP-SETL-${SUFFIX}`,
        `/finance/legacy-open-items?search=OP-SETL-${SUFFIX}&settled=true`,
      ],
    ])(
      'links legacy open item %s so the list shows it',
      async (docNo, href) => {
        const groups = await groupsFor(adminToken, docNo, {
          types: 'legacy_open_item',
        });
        expect(groups[0].results.map((r) => r.href)).toEqual([href]);
      },
    );

    it('finds an invoice by a bare-digit number fragment', async () => {
      const groups = await groupsFor(adminToken, SUFFIX, { types: 'invoice' });
      expect(groups[0].results.map((r) => r.id)).toContain(ids.invoice);
    });

    it('finds a draft invoice by its draft number and titles it with that number', async () => {
      const draft = await prismaA.invoice.findFirst({
        where: { id: ids.draftInvoice },
        select: { draft_number: true },
      });
      const groups = await groupsFor(adminToken, draft!.draft_number, {
        types: 'invoice',
      });
      const hit = groups[0].results.find((r) => r.id === ids.draftInvoice);
      expect(hit).toMatchObject({
        type: 'invoice',
        title: draft!.draft_number,
        href: `/sales/invoices/${ids.draftInvoice}`,
      });
    });

    it('finds an invoice by the plate of its workshop order vehicle and shows the plate', async () => {
      const groups = await groupsFor(adminToken, PLATE_NORMALIZED, {
        types: 'invoice',
      });
      const hit = groups[0].results.find((r) => r.id === ids.orderInvoice);
      expect(hit).toBeDefined();
      expect(hit!.subtitle).toContain(PLATE);
    });

    it('returns every ADMIN group in registry order', async () => {
      const groups = await groupsFor(adminToken, `Searchable${SUFFIX}`);
      expect(groups.map((g) => g.type)).toEqual(
        providers
          .filter((p) => p.allowedRoles.includes('ADMIN'))
          .map((p) => p.type),
      );
    });

    it('finds a customer by multi-word name in any order, by email, and by formatted phone', async () => {
      for (const q of [
        `searchable${SUFFIX} hubertus`,
        `hubertus.${SUFFIX}@searchable.example.test`,
        `+43 660 ${SUFFIX}`,
      ]) {
        const groups = await groupsFor(adminToken, q, { types: 'customer' });
        expect(groups[0].results.map((r) => r.id)).toContain(ids.customer);
      }
    });

    it('AUT-1248: finds a customer with a typo as a similarity hit, but not a document number with a typo', async () => {
      const typo = await groupsFor(adminToken, `searchabel${SUFFIX}`, {
        types: 'customer',
      });
      const hit = typo[0].results.find((r) => r.id === ids.customer);
      expect(hit).toMatchObject({ fuzzy: true });
      expect(hit!.score).toBeLessThan(0.5);
      const swapped = await groupsFor(adminToken, `searcahble${SUFFIX}`, {
        types: 'customer',
      });
      expect(
        swapped[0].results.find((r) => r.id === ids.customer),
      ).toMatchObject({ fuzzy: true });

      const exact = await groupsFor(adminToken, `searchable${SUFFIX}`, {
        types: 'customer',
      });
      const exactHit = exact[0].results.find((r) => r.id === ids.customer);
      expect(exactHit).toBeDefined();
      expect(exactHit!.fuzzy).toBeUndefined();

      const orderTypo = await groupsFor(
        adminToken,
        `WO-APP-${Number(SUFFIX) + 1}`,
      );
      expect(orderTypo.flatMap((g) => g.results).some((r) => r.fuzzy)).toBe(
        false,
      );
    });

    it('finds customers and vehicles by incadea external_id (exact and prefix)', async () => {
      for (const q of [`INC-C-${SUFFIX}`, `INC-C-`]) {
        const groups = await groupsFor(adminToken, q, { types: 'customer' });
        expect(groups[0].results.map((r) => r.id)).toContain(ids.customer);
      }
      for (const q of [`INC-V-${SUFFIX}`, `INC-V-`]) {
        const groups = await groupsFor(adminToken, q, { types: 'vehicle' });
        expect(groups[0].results.map((r) => r.id)).toContain(ids.vehicle);
      }
    });

    it('finds a vehicle by VIN, VIN prefix and suffix, and by plate however it is typed', async () => {
      for (const q of [
        VIN,
        'SRCHVN0000',
        'VN00000000001',
        'w-7777-sx',
        'w.7777.sx',
        'W 7777',
      ]) {
        const groups = await groupsFor(adminToken, q, { types: 'vehicle' });
        expect(groups[0].results.map((r) => r.id)).toContain(ids.vehicle);
      }
    });

    it('finds vehicles by the plate part after the district code, directly and not only as a suggestion (AUT-2491)', async () => {
      const partA = `QA${SUFFIX}A`;
      const partB = `QA${SUFFIX}B`;
      await prismaA.vehicle.createMany({
        data: [partA, partB].map((part, index) => ({
          tenant_id: tenantA.tenantId,
          make: 'Platepart',
          model: `Probe${index}`,
          year: 2020,
          plate: `W-${part}`,
          plate_normalized: `W${part}`,
          customer_id: ids.customer,
        })),
      });
      const rows = await prismaA.vehicle.findMany({
        where: { tenant_id: tenantA.tenantId, make: 'Platepart' },
        select: { id: true, plate: true },
      });
      const idOf = (plate: string) => rows.find((r) => r.plate === plate)!.id;
      const idA = idOf(`W-${partA}`);
      const idB = idOf(`W-${partB}`);

      // Shared prefix of both plates: both appear.
      const shared = await groupsFor(adminToken, `QA${SUFFIX}`, {
        types: 'vehicle',
      });
      expect(shared[0].results.map((r) => r.id)).toEqual(
        expect.arrayContaining([idA, idB]),
      );
      // Full part, any case or separator, and the full plate: the same vehicle.
      for (const q of [
        partB,
        partB.toLowerCase(),
        `W ${partB}`,
        `W-${partB}`,
      ]) {
        const groups = await groupsFor(adminToken, q, { types: 'vehicle' });
        const hit = groups[0].results.find((r) => r.id === idB);
        expect(hit).toBeDefined();
        // A direct hit, never a fuzzy "did you mean" suggestion.
        expect(hit!.fuzzy).toBeUndefined();
      }
    });

    it('finds a part by its SKU however it is typed (AUT-1447)', async () => {
      await prismaA.catalogItem.createMany({
        data: [
          {
            tenant_id: tenantA.tenantId,
            sku: 'OF-1007-MAH',
            name: `SkuSearch${SUFFIX} Oil Filter`,
            retail_price: 10,
          },
          {
            tenant_id: tenantA.tenantId,
            sku: `06J-115-561-B${SUFFIX}`,
            name: `SkuSearch${SUFFIX} Part`,
            retail_price: 10,
          },
        ],
      });
      for (const q of [
        'of1007',
        'OF 1007',
        'of-1007-mah',
        `06J115561B${SUFFIX}`,
      ]) {
        const groups = await groupsFor(adminToken, q, { types: 'part' });
        expect(groups[0].results.map((r) => r.subtitle)).toContain(
          q.startsWith('06') ? `06J-115-561-B${SUFFIX}` : 'OF-1007-MAH',
        );
      }
      const other = await groupsFor(tenantBToken, 'of1007', { types: 'part' });
      expect(other[0].results.map((r) => r.subtitle)).not.toContain(
        'OF-1007-MAH',
      );
    });

    it('finds a Bosch part number starting with 0 alongside customer phone search (AUT-3126)', async () => {
      const boschSku = '0 986 494 123';
      const boschPart = await prismaA.catalogItem.create({
        data: {
          tenant_id: tenantA.tenantId,
          sku: boschSku,
          name: `BoschFilter${SUFFIX}`,
          retail_price: 25,
        },
      });
      const phoneCustomer = await prismaA.customer.create({
        data: {
          tenant_id: tenantA.tenantId,
          first_name: 'Bosch',
          last_name: `Phone${SUFFIX}`,
          phone: '0 986 494 123',
          phone_digits: '0986494123',
        },
      });
      for (const q of ['0 986 494 123', '0986494123', '0986-494-123']) {
        const groups = await groupsFor(adminToken, q, {
          types: 'part,customer',
        });
        const partGroup = groups.find((g) => g.type === 'part');
        const customerGroup = groups.find((g) => g.type === 'customer');
        expect(partGroup?.results.map((r) => r.id)).toContain(boschPart.id);
        expect(customerGroup?.results.map((r) => r.id)).toContain(
          phoneCustomer.id,
        );
      }
      const other = await groupsFor(tenantBToken, '0986494123', {
        types: 'part',
      });
      expect(other[0].results.map((r) => r.id)).not.toContain(boschPart.id);
    });

    it('finds a customer and a workshop order by id', async () => {
      for (const [id, type] of [
        [ids.customer, 'customer'],
        [ids.orderMain, 'workshop_order'],
      ]) {
        const groups = await groupsFor(adminToken, id, { types: type });
        expect(groups[0].results.map((r) => r.id)).toContain(id);
      }
    });

    it('ranks an exact document number above a partial one', async () => {
      const groups = await groupsFor(adminToken, `WO-SRCH-${SUFFIX}-1`, {
        types: 'workshop_order',
      });
      expect(groups[0].results[0]).toMatchObject({
        id: ids.orderMain,
        score: 1,
      });
    });

    it('treats % and _ as literal characters, not wildcards', async () => {
      for (const q of ['%%', '__', 'Hub%']) {
        const groups = await groupsFor(adminToken, q, { types: 'customer' });
        expect(groups[0].results).toEqual([]);
      }
    });

    it('honours types and limit', async () => {
      const groups = await groupsFor(adminToken, `WO-SRCH-${SUFFIX}`, {
        types: 'workshop_order',
        limit: 1,
      });
      expect(groups).toHaveLength(1);
      expect(groups[0].results).toHaveLength(1);
    });
  });

  describe('tenant isolation', () => {
    it('tenant B sees nothing of tenant A for any registered provider', async () => {
      const fixtureByType: Record<SearchResultType, string> = {
        customer: `Searchable${SUFFIX}`,
        vehicle: PLATE_NORMALIZED,
        stock_vehicle: `Lot${SUFFIX}`,
        tyre_set: 'W-1130QA',
        workshop_order: `WO-SRCH-${SUFFIX}-1`,
        mechanic_task: `Ölservice ${SUFFIX}`,
        appointment: `WO-APP-${SUFFIX}`,
        booking_request: `Onlineheld${SUFFIX}`,
        estimate: `KV-SRCH-${SUFFIX}`,
        sales_order: `SO-SRCH-${SUFFIX}`,
        vehicle_sale: `VS-SRCH-${SUFFIX}`,
        invoice: `RE-SRCH-${SUFFIX}`,
        credit_note: `GS-SRCH-${SUFFIX}`,
        legacy_open_item: `OP-SRCH-${SUFFIX}`,
        part: `SRCH-PAD-${SUFFIX}`,
        labor_operation: `AW-SRCH-${SUFFIX}`,
        vendor: `VND-${SUFFIX}`,
        purchase_order: `PO-SRCH-${SUFFIX}`,
        purchase_invoice: `ER-SRCH-${SUFFIX}`,
        stock_transfer: `TR-SRCH-${SUFFIX}`,
        inventory_count: `IV-SRCH-${SUFFIX}`,
        vehicle_notice: `UIA-RC-${SUFFIX}`,
        employee: `Searchable Mechanic ${SUFFIX}`,
        user: `User${SUFFIX}`,
        legal_entity: `ATU${SUFFIX}`,
        site: `Searchable Standort ${SUFFIX}`,
      };
      for (const p of providers) {
        const q = fixtureByType[p.type];
        expect(q).toBeDefined();
        if (p.type === 'mechanic_task') {
          // TECH-only type: a tenant B ADMIN never receives the group at all.
          expect(await groupsFor(tenantBToken, q, { types: p.type })).toEqual(
            [],
          );
          continue;
        }
        const tenantAHits = await groupsFor(adminToken, q, { types: p.type });
        expect(tenantAHits[0].results.length).toBeGreaterThan(0);

        const tenantBHits = await groupsFor(tenantBToken, q, { types: p.type });
        expect(tenantBHits[0].results).toEqual([]);
      }
      const idGroups = await groupsFor(tenantBToken, ids.customer);
      expect(idGroups.flatMap((g) => g.results)).toEqual([]);
    });
  });

  describe('site rule', () => {
    it('lists active-site orders first, then other authorized sites with siteId, never an unauthorized site', async () => {
      const groups = await groupsFor(adminToken, `WO-SRCH-${SUFFIX}`, {
        types: 'workshop_order',
      });
      const results = groups[0].results;
      expect(results.map((r) => [r.id, r.siteId])).toEqual([
        [ids.orderMain, mainSiteId],
        [ids.orderBranch, branchSiteId],
      ]);
      expect(results.map((r) => r.id)).not.toContain(ids.orderForeign);
    });

    it('returns the invoice with its site', async () => {
      const groups = await groupsFor(adminToken, `RE-SRCH-${SUFFIX}`, {
        types: 'invoice',
      });
      expect(groups[0].results[0]).toMatchObject({
        id: ids.invoice,
        siteId: mainSiteId,
      });
    });
  });

  describe('role split', () => {
    it('returns exactly each role allowed types in registry order and drops/rejects disallowed types', async () => {
      const roleTokens: Array<{ role: string; token: string }> = [
        { role: 'OWNER', token: ownerToken },
        { role: 'ADMIN', token: adminToken },
        { role: 'SALES', token: salesToken },
        { role: 'TECH', token: techToken },
        { role: 'DEMO', token: demoToken },
      ];
      for (const { role, token } of roleTokens) {
        const expectedTypes = providers
          .filter((p) => p.allowedRoles.includes(role))
          .map((p) => p.type);
        const groups = await groupsFor(token, `Searchable${SUFFIX}`);
        expect(groups.map((g) => g.type)).toEqual(expectedTypes);

        for (const p of providers.filter(
          (item) => !item.allowedRoles.includes(role),
        )) {
          const restricted = await groupsFor(token, `Searchable${SUFFIX}`, {
            types: p.type,
          });
          expect(restricted).toEqual([]);
        }
      }
    });

    it('TECH receives no customer, vehicle, order or appointment hit that opens a blocked page', async () => {
      for (const q of [
        `Searchable${SUFFIX}`,
        PLATE,
        `WO-SRCH-${SUFFIX}-1`,
        `hubertus.${SUFFIX}@searchable.example.test`,
        `+43 660 ${SUFFIX}`,
      ]) {
        const groups = await groupsFor(techToken, q);
        expect(groups.map((g) => g.type)).toEqual(['mechanic_task']);
        expect(JSON.stringify(groups)).not.toContain('@searchable.example');
      }
      for (const types of [
        'customer',
        'vehicle',
        'workshop_order',
        'appointment',
      ]) {
        expect(await groupsFor(techToken, PLATE, { types })).toEqual([]);
      }
    });

    it('TECH finds only their own open tasks by title, plate and order number, and each hit opens the task', async () => {
      for (const q of [`Ölservice ${SUFFIX}`, `WO-SRCH-${SUFFIX}-1`]) {
        const groups = await groupsFor(techToken, q);
        expect(groups).toHaveLength(1);
        expect(groups[0].results.map((r) => r.id)).toEqual([ids.mechanic_task]);
        expect(groups[0].results[0].href).toBe(
          `/mechanic/tasks/${ids.mechanic_task}`,
        );
      }
      // The plate is shared by every order of the fixture: own tasks (task or order assignment) only.
      const byPlate = await groupsFor(techToken, PLATE);
      expect(byPlate).toHaveLength(1);
      expect(byPlate[0].results.map((r) => r.id).sort()).toEqual(
        [ids.mechanic_task, ids.taskOwnMechanicOrder].sort(),
      );
    });

    it('TECH never finds tasks of another mechanic, set on the task or inherited from the order', async () => {
      // All three sit on a site the TECH user belongs to, so only the ownership rule hides them.
      const foreign = await groupsFor(techToken, `Ölservice fremd ${SUFFIX}`);
      expect(foreign[0].results).toEqual([]);
      const inheritedForeign = await groupsFor(
        techToken,
        `Ölservice Auftrag fremd ${SUFFIX}`,
      );
      expect(inheritedForeign[0].results).toEqual([]);
      const inheritedOwn = await groupsFor(
        techToken,
        `Ölservice Auftrag eigen ${SUFFIX}`,
      );
      expect(inheritedOwn[0].results.map((r) => r.id)).toEqual([
        ids.taskOwnMechanicOrder,
      ]);
    });

    it('ADMIN never receives the mechanic task group', async () => {
      const groups = await groupsFor(adminToken, `Ölservice ${SUFFIX}`);
      expect(groups.map((g) => g.type)).not.toContain('mechanic_task');
    });

    it('ADMIN finds orders by customer email, which TECH cannot', async () => {
      const groups = await groupsFor(
        adminToken,
        `hubertus.${SUFFIX}@searchable.example.test`,
        { types: 'workshop_order' },
      );
      expect(groups[0].results.map((r) => r.id)).toContain(ids.orderMain);
    });

    it('ADMIN sees the contact subtitle that TECH does not', async () => {
      const groups = await groupsFor(adminToken, `Searchable${SUFFIX}`, {
        types: 'customer',
      });
      const hit = groups[0].results.find((r) => r.id === ids.customer)!;
      expect(hit.subtitle).toContain('@searchable.example.test');
    });
  });

  describe('validation', () => {
    it('rejects a q shorter than 2 characters', async () => {
      expect((await search(adminToken, { q: 'a' })).status).toBe(400);
      expect((await search(adminToken, { q: ' a ' })).status).toBe(400);
      expect((await search(adminToken, {})).status).toBe(400);
    });

    it('allows a single digit', async () => {
      const res = await search(adminToken, { q: '7' });
      expect(res.status).toBe(200);
    });

    it('rejects an out-of-range limit and an unknown type', async () => {
      expect((await search(adminToken, { q: 'max', limit: 11 })).status).toBe(
        400,
      );
      expect((await search(adminToken, { q: 'max', limit: 0 })).status).toBe(
        400,
      );
      expect(
        (await search(adminToken, { q: 'max', types: 'bogus' })).status,
      ).toBe(400);
    });

    it('treats an empty types list as not set', async () => {
      const res = await search(adminToken, { q: 'max', types: '' });
      expect(res.status).toBe(200);
      expect(res.body.groups.length).toBeGreaterThan(0);
    });

    it('requires authentication', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/search')
        .query({ q: 'max' });
      expect(res.status).toBe(401);
    });
  });

  describe('umlauts and sharp s', () => {
    it('matches German umlauts case-insensitively (MÜLLER finds Müller) for every registered provider', async () => {
      for (const p of providers.filter((item) =>
        item.allowedRoles.includes('ADMIN'),
      )) {
        const expectedId = umlautIds[p.type];
        expect(expectedId).toBeDefined();
        const groups = await groupsFor(adminToken, `MÜLLER${SUFFIX}`, {
          types: p.type,
        });
        expect(groups[0].results.map((r) => r.id)).toContain(expectedId);
      }
    });

    it('matches ä/ö case-insensitively and folds ß to ss (AUT-1250)', async () => {
      const oeGroups = await groupsFor(adminToken, 'ÖSTERREICH', {
        types: 'customer',
      });
      expect(oeGroups[0].results.map((r) => r.id)).toContain(
        umlautIds.customer,
      );

      const aeGroups = await groupsFor(adminToken, 'ÄRGER', {
        types: 'vehicle',
      });
      expect(aeGroups[0].results.map((r) => r.id)).toContain(umlautIds.vehicle);

      const exactSharpS = await groupsFor(adminToken, `Straße${SUFFIX}`, {
        types: 'customer',
      });
      expect(exactSharpS[0].results.map((r) => r.id)).toContain(
        umlautIds.customer,
      );

      const foldedSharpS = await groupsFor(adminToken, `strasse${SUFFIX}`, {
        types: 'customer',
      });
      expect(foldedSharpS[0].results.map((r) => r.id)).toContain(
        umlautIds.customer,
      );
    });
  });

  describe('partial failure', () => {
    async function openSearchStream(token: string, q: string, types: string[]) {
      return fetch(`${await app.getUrl()}/api/search/stream`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q, types: types.join(',') }),
      });
    }

    beforeAll(async () => {
      await app.listen(0, '127.0.0.1');
    });

    it('streams scoped workshop hits within 500 ms while another provider takes 2 s', async () => {
      const customer = providers.find(
        (provider) => provider.type === 'customer',
      )!;
      const searchCustomer = customer.search.bind(customer);
      const slow = jest
        .spyOn(customer, 'search')
        .mockImplementation(async (ctx) => {
          // The delay simulates the slow provider whose latency this test isolates.
          await new Promise((resolve) => setTimeout(resolve, 2000));
          return searchCustomer(ctx);
        });
      const q = `WO-SRCH-${SUFFIX}`;
      try {
        const startedAt = performance.now();
        const response = await openSearchStream(salesToken, q, [
          'customer',
          'workshop_order',
        ]);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain(
          'application/x-ndjson',
        );
        const reader = response
          .body!.pipeThrough(new TextDecoderStream())
          .getReader();
        try {
          let received = '';
          while (!received.includes('\n')) {
            const chunk = await reader.read();
            if (chunk.done)
              throw new Error('Search ended before returning a group');
            received += chunk.value;
          }
          expect(performance.now() - startedAt).toBeLessThan(500);
          const first = JSON.parse(received.split('\n')[0]) as Group;
          expect(first.type).toBe('workshop_order');
          expect(first.results.map((r) => [r.id, r.siteId])).toEqual([
            [ids.orderMain, mainSiteId],
          ]);

          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            received += chunk.value;
          }
          expect(
            received
              .trim()
              .split('\n')
              .map((line) => (JSON.parse(line) as Group).type),
          ).toEqual(['workshop_order', 'customer']);
        } finally {
          await reader.cancel();
        }

        const otherTenant = await openSearchStream(tenantBToken, q, [
          'workshop_order',
        ]);
        expect(JSON.parse((await otherTenant.text()).trim())).toEqual({
          type: 'workshop_order',
          results: [],
        });
      } finally {
        slow.mockRestore();
      }
    });

    it('returns 200 with error: unavailable on the failing group without affecting other groups', async () => {
      const spy = jest
        .spyOn(providers[0], 'search')
        .mockRejectedValueOnce(new Error('provider boom'));
      try {
        const response = await openSearchStream(
          adminToken,
          `Searchable${SUFFIX}`,
          ['customer', 'part'],
        );
        expect(response.status).toBe(200);
        const groups = (await response.text())
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as Group);
        const failing = groups.find((g) => g.type === providers[0].type);
        expect(failing).toEqual({
          type: providers[0].type,
          results: [],
          error: 'unavailable',
        });
        const partGroup = groups.find((g) => g.type === 'part');
        expect(partGroup?.error).toBeUndefined();
        expect(partGroup?.results.map((r) => r.id)).toContain(ids.part);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('tyre sets (AUT-1120)', () => {
    it.each(['W-1130QA', 'W 1130 QA'])(
      'WHEN searching %s THEN a tyre_set group lists the 3 W-1130QA sets and excludes foreign site sets',
      async (q: string) => {
        const groups = await groupsFor(adminToken, q);
        const tyreGroup = groups.find((g) => g.type === 'tyre_set');
        expect(tyreGroup).toBeDefined();
        const returnedIds = tyreGroup!.results.map((r) => r.id).sort();
        expect(returnedIds).toEqual(ids.tyreSetMainAll.split(',').sort());
        expect(returnedIds).not.toContain(ids.tyreSetForeign);
      },
    );

    it.each(['TECH', 'DEMO'] as const)(
      'WHEN a role without tyre.set.read (%s) searches W-1130QA THEN no tyre_set group is returned',
      async (role) => {
        const token = role === 'TECH' ? techToken : demoToken;
        const groups = await groupsFor(token, 'W-1130QA');
        expect(groups.find((g) => g.type === 'tyre_set')).toBeUndefined();
      },
    );
  });
});
