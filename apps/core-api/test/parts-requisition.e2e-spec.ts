import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type ReservationFixture = {
  tenant: TestTenantResult;
  prisma: PrismaService;
  siteId: string;
  authToken: string;
  orderId: string;
  lineId: string;
  stockId: string;
  sourceLocationId: string;
  stagingLocationId: string;
  catalogItemId: string;
  brandId: number;
  vendorId: string;
};

describe('Parts requisition persistence and site authorization (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let fixture: ReservationFixture;
  const createdTenants: TestTenantResult[] = [];

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    fixture = await createReservationFixture('parts-reservation');
    createdTenants.push(fixture.tenant);
  });

  afterEach(async () => {
    while (createdTenants.length > 0) {
      const tenant = createdTenants.pop();
      if (tenant) {
        await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
          () => undefined,
        );
      }
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  it('serializes last-unit reservations with one success and one conflict', async () => {
    const responses = await Promise.all([
      postReservation(
        fixture.authToken,
        fixture.lineId,
        fixture.sourceLocationId,
      ),
      postReservation(
        fixture.authToken,
        fixture.lineId,
        fixture.sourceLocationId,
      ),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);

    const stock = await fixture.prisma.inventoryStock.findFirstOrThrow({
      where: { id: fixture.stockId },
    });
    expect(stock.quantity_reserved).toEqual(new Prisma.Decimal('1'));

    const reservationCount = await fixture.prisma.partsReservation.count({
      where: { workshop_task_line_item_id: fixture.lineId },
    });
    expect(reservationCount).toBe(1);

    const task = await fixture.prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: fixture.orderId },
    });
    expect(task.line_items_version).toBe(1);
  });

  it('rejects TECH reservation access before any database mutation', async () => {
    const techIdentity = await createTechIdentity(fixture);

    const response = await postReservation(
      techIdentity.authToken,
      fixture.lineId,
      fixture.sourceLocationId,
    );

    expect(response.status).toBe(403);
    await expectReservationState(fixture, {
      quantityReserved: '0',
      reservationCount: 0,
      lineItemsVersion: 0,
    });
  });

  it('rejects a source location from another site or tenant', async () => {
    const otherSiteLocationId = await createOtherSiteBin(fixture);
    const otherTenantFixture = await createReservationFixture(
      'parts-reservation-other-tenant',
    );
    createdTenants.push(otherTenantFixture.tenant);

    const otherSiteResponse = await postReservation(
      fixture.authToken,
      fixture.lineId,
      otherSiteLocationId,
    );
    const otherTenantResponse = await postReservation(
      fixture.authToken,
      fixture.lineId,
      otherTenantFixture.sourceLocationId,
    );

    expect(otherSiteResponse.status).toBe(422);
    expect(otherTenantResponse.status).toBe(422);
    await expectReservationState(fixture, {
      quantityReserved: '0',
      reservationCount: 0,
      lineItemsVersion: 0,
    });
  });

  it('rejects a non-bin source before reserving ATP', async () => {
    const nonBinFixture = await createReservationFixture(
      'parts-reservation-non-bin',
      'warehouse',
    );
    createdTenants.push(nonBinFixture.tenant);

    const response = await postReservation(
      nonBinFixture.authToken,
      nonBinFixture.lineId,
      nonBinFixture.sourceLocationId,
    );

    expect(response.status).toBe(422);
    await expectReservationState(nonBinFixture, {
      quantityReserved: '0',
      reservationCount: 0,
      lineItemsVersion: 0,
    });
  });

  it('reserves an unstaged site-owned order when the source bin matches its site', async () => {
    const unstagedFixture = await createReservationFixture(
      'parts-reservation-unstaged',
      'bin',
      false,
    );
    createdTenants.push(unstagedFixture.tenant);

    const reservationResponse = await postReservation(
      unstagedFixture.authToken,
      unstagedFixture.lineId,
      unstagedFixture.sourceLocationId,
    );
    expect(reservationResponse.status).toBe(201);

    await expectReservationState(unstagedFixture, {
      quantityReserved: '1',
      reservationCount: 1,
      lineItemsVersion: 1,
    });
  });

  it('discovers shortages for an unstaged site-owned order', async () => {
    const unstagedFixture = await createReservationFixture(
      'parts-shortage-unstaged',
      'bin',
      false,
    );
    createdTenants.push(unstagedFixture.tenant);

    const shortagesResponse = await request(app.getHttpServer())
      .get('/api/parts-requisitions/shortages')
      .set('Authorization', `Bearer ${unstagedFixture.authToken}`)
      .expect(200);

    expect(shortagesResponse.body.data).toEqual([
      expect.objectContaining({
        workshopOrderId: unstagedFixture.orderId,
        workshopTaskLineItemId: unstagedFixture.lineId,
        siteId: unstagedFixture.siteId,
        shortageQuantity: '1',
      }),
    ]);
  });

  it('shows other-site stock and the open transfer of the order, never across legal entity or tenant (AUT-3545)', async () => {
    const { prisma, tenant, catalogItemId } = fixture;
    await createOtherSiteBin(fixture);
    const otherSite = await prisma.site.findFirstOrThrow({
      where: { name: 'Other site' },
    });
    const bin = await prisma.storageLocation.findFirstOrThrow({
      where: { site_id: otherSite.id },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItemId,
        site_id: otherSite.id,
        location_id: bin.id,
        quantity_on_hand: 5,
      },
    });
    const otherTenant = await createReservationFixture('parts-transfer-other');
    createdTenants.push(otherTenant.tenant);
    const shortages = async (authToken: string) => {
      const response = await request(app.getHttpServer())
        .get('/api/parts-requisitions/shortages')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return response.body.data[0];
    };

    expect(await shortages(fixture.authToken)).toEqual(
      expect.objectContaining({
        otherSiteStock: [
          { siteId: otherSite.id, siteName: 'Other site', freeQuantity: '5' },
        ],
        openTransfers: [],
      }),
    );

    const created = await request(app.getHttpServer())
      .post('/api/stock-transfers')
      .set('Authorization', `Bearer ${fixture.authToken}`)
      .send({
        fromSiteId: otherSite.id,
        toSiteId: fixture.siteId,
        workshopOrderId: fixture.orderId,
        lines: [{ catalogItemId, requestedQty: 1 }],
      })
      .expect(201);

    expect((await shortages(fixture.authToken)).openTransfers).toEqual([
      {
        transferId: created.body.id,
        transferNumber: created.body.transferNumber,
        fromSiteName: 'Other site',
        status: 'REQUESTED',
        quantity: '1',
      },
    ]);
    expect(await shortages(otherTenant.authToken)).toEqual(
      expect.objectContaining({ otherSiteStock: [], openTransfers: [] }),
    );

    const otherEntity = await prisma.legalEntity.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Other GmbH',
        country_iso: 'AT',
      },
    });
    await prisma.site.update({
      where: { id: otherSite.id },
      data: { legal_entity_id: otherEntity.id },
    });
    expect((await shortages(fixture.authToken)).otherSiteStock).toEqual([]);
  });

  it('suggests the last price and the last used vendor per article, never across tenants (AUT-2782)', async () => {
    const { prisma, tenant, catalogItemId, vendorId, siteId } = fixture;
    await prisma.vendorArticle.create({
      data: {
        tenant_id: tenant.tenantId,
        vendor_id: vendorId,
        catalog_item_id: catalogItemId,
        vendor_article_no: 'VA-1',
        last_cost: 11.9,
      },
    });
    const orderFrom = (status: 'DRAFT' | 'CANCELLED', orderVendorId: string) =>
      prisma.purchaseOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          vendor_id: orderVendorId,
          order_number: `PO-${status}-${Date.now()}`,
          status,
          items: {
            create: {
              tenant_id: tenant.tenantId,
              catalog_item_id: catalogItemId,
              quantity: 1,
              unit_cost: 12,
            },
          },
        },
      });
    await orderFrom('DRAFT', vendorId);
    const cancelledVendor = await prisma.vendor.create({
      data: { tenant_id: tenant.tenantId, name: 'Only cancelled' },
    });
    await orderFrom('CANCELLED', cancelledVendor.id);
    const otherTenant = await createReservationFixture('parts-vendor-hints');
    createdTenants.push(otherTenant.tenant);
    const first = async (authToken: string) => {
      const response = await request(app.getHttpServer())
        .get('/api/parts-requisitions/shortages')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return response.body.data[0];
    };

    expect(await first(fixture.authToken)).toEqual(
      expect.objectContaining({
        vendorCosts: [{ vendorId, unitCost: '11.90' }],
        vendorHistory: [expect.objectContaining({ vendorId, brandIds: [] })],
        brandHasVendor: true,
      }),
    );
    expect(await first(otherTenant.authToken)).toEqual(
      expect.objectContaining({ vendorCosts: [], vendorHistory: [] }),
    );
  });

  it('finds the 101st vendor carrying a brand by server-side search (AUT-2782)', async () => {
    const { prisma, tenant, brandId } = fixture;
    const names = Array.from(
      { length: 101 },
      (_, index) => `Supplier ${String(index + 1).padStart(3, '0')}`,
    );
    for (const name of names) {
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name,
          supportedBrands: { connect: { id: brandId } },
        },
      });
    }
    const list = async (query: Record<string, string>) => {
      const response = await request(app.getHttpServer())
        .get('/api/vendors')
        .query({ page: '1', pageSize: '20', ...query })
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .expect(200);
      return response.body;
    };

    // AUT-4351: the fixture vendor has no brands, so it carries every brand (101 branded + 1).
    const unfiltered = await list({ requiredBrandIds: String(brandId) });
    expect(unfiltered.meta.total).toBe(102);
    expect(unfiltered.data).toHaveLength(20);
    const found = await list({
      requiredBrandIds: String(brandId),
      search: 'Supplier 101',
    });
    expect(found.data.map((row: { name: string }) => row.name)).toEqual([
      'Supplier 101',
    ]);
    const none = await list({ requiredBrandIds: `${brandId},2147483000` });
    expect(none.data.map((row: { name: string }) => row.name)).toEqual([
      'parts-reservation vendor',
    ]);
  });

  it('counts only open lines of the own tenant and active site for the menu number (AUT-2783)', async () => {
    const { prisma, lineId } = fixture;
    const otherTenant = await createReservationFixture('parts-count-other');
    createdTenants.push(otherTenant.tenant);
    await createOtherSiteBin(fixture);
    const otherSite = await prisma.site.findFirstOrThrow({
      where: { name: 'Other site' },
    });
    const count = async () => {
      const response = await request(app.getHttpServer())
        .get('/api/parts-requisitions/shortages')
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .expect(200);
      expect(response.body.meta.total).toBe(response.body.data.length);
      return response.body.data.map(
        (row: { workshopTaskLineItemId: string }) => row.workshopTaskLineItemId,
      );
    };

    expect(await count()).toEqual([lineId]);

    await prisma.workshopOrder.update({
      where: { id: fixture.orderId },
      data: { site_id: otherSite.id },
    });
    expect(await count()).toEqual([]);
  });

  it('lists a free-text line without status, assigns an article and orders it', async () => {
    const freeText = await createReservationFixture('parts-free-text');
    createdTenants.push(freeText.tenant);
    // Free text of the service advisor: no status, no article, no stock to reserve.
    await freeText.prisma.workshopTaskLineItem.update({
      where: { id: freeText.lineId },
      data: {
        part_execution_status: null,
        catalog_item_id: null,
        item_no: 'FREI-1',
        description: 'FREI-1',
      },
    });
    await freeText.prisma.inventoryStock.delete({
      where: { id: freeText.stockId },
    });

    const shortages = await request(app.getHttpServer())
      .get('/api/parts-requisitions/shortages')
      .set('Authorization', `Bearer ${freeText.authToken}`)
      .expect(200);
    expect(shortages.body.data).toEqual([
      expect.objectContaining({
        workshopTaskLineItemId: freeText.lineId,
        catalogItemId: null,
      }),
    ]);

    await request(app.getHttpServer())
      .post(`/api/workshop/part-requests/${freeText.lineId}/assign`)
      .set('Authorization', `Bearer ${freeText.authToken}`)
      .send({ catalogItemId: freeText.catalogItemId })
      .expect(200);

    const sheet = await postRequisitionSheet(freeText, [
      { lineId: freeText.lineId, quantity: 1 },
    ]);
    expect(sheet.status).toBe(201);
  });

  it('undoes an assignment: the request is open again and its stock is free (AUT-4110)', async () => {
    const { prisma, lineId, stockId, catalogItemId, authToken } = fixture;
    await prisma.workshopTaskLineItem.update({
      where: { id: lineId },
      data: {
        part_execution_status: 'REQUESTED',
        catalog_item_id: null,
        item_no: '',
        description: 'Verschleisswarnkontakt',
      },
    });
    const reserved = async () =>
      (
        await prisma.inventoryStock.findFirstOrThrow({
          where: { id: stockId, tenant_id: fixture.tenant.tenantId },
        })
      ).quantity_reserved.toString();
    const post = (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/workshop/part-requests/${lineId}/${path}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);

    await post('assign', { catalogItemId }).expect(200);
    expect(await reserved()).not.toBe('0');

    await post('assign/undo').expect(200);

    expect(await reserved()).toBe('0');
    await expect(
      prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: lineId, tenant_id: fixture.tenant.tenantId },
      }),
    ).resolves.toMatchObject({
      catalog_item_id: null,
      item_no: '',
      description: 'Verschleisswarnkontakt',
      requested_text: null,
      part_execution_status: 'REQUESTED',
    });
    const open = await request(app.getHttpServer())
      .get('/api/workshop/part-requests')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(open.body.data).toEqual([
      expect.objectContaining({ lineItemId: lineId }),
    ]);
    await post('assign/undo').expect(409);
  });

  it('keeps cancelled lines out of the shortages list', async () => {
    await fixture.prisma.workshopTaskLineItem.update({
      where: { id: fixture.lineId },
      data: { part_execution_status: 'CANCELLED' },
    });

    const shortages = await request(app.getHttpServer())
      .get('/api/parts-requisitions/shortages')
      .set('Authorization', `Bearer ${fixture.authToken}`)
      .expect(200);
    expect(shortages.body.data).toEqual([]);
  });

  it('fails closed for a legacy order without persisted site ownership', async () => {
    const legacyFixture = await createReservationFixture(
      'parts-reservation-legacy-null-site',
      'bin',
      false,
      false,
    );
    createdTenants.push(legacyFixture.tenant);

    const reservationResponse = await postReservation(
      legacyFixture.authToken,
      legacyFixture.lineId,
      legacyFixture.sourceLocationId,
    );
    expect(reservationResponse.status).toBe(422);

    const shortagesResponse = await request(app.getHttpServer())
      .get('/api/parts-requisitions/shortages')
      .set('Authorization', `Bearer ${legacyFixture.authToken}`)
      .expect(200);

    expect(shortagesResponse.body.data).toEqual([]);
    await expectReservationState(legacyFixture, {
      quantityReserved: '0',
      reservationCount: 0,
      lineItemsVersion: 0,
    });
  });

  describe('return staged parts to stock (AUT-4402)', () => {
    beforeEach(async () => {
      await fixture.prisma.workshopTaskLineItem.update({
        where: { id: fixture.lineId },
        data: { quantity: 2 },
      });
      await fixture.prisma.inventoryStock.update({
        where: { id: fixture.stockId },
        data: { quantity_on_hand: 2 },
      });
      await postPick(2).expect(201);
    });

    function postPick(quantity: number) {
      return request(app.getHttpServer())
        .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          destinationLocationId: fixture.stagingLocationId,
          items: [
            {
              workshopTaskLineItemId: fixture.lineId,
              quantity,
              sourceLocationId: fixture.sourceLocationId,
            },
          ],
        });
    }

    async function postReturn(body: {
      quantity: number;
      stillNeeded?: boolean;
    }) {
      const { workshop_task_id } =
        await fixture.prisma.workshopTaskLineItem.findFirstOrThrow({
          where: { id: fixture.lineId },
          select: { workshop_task_id: true },
        });
      return request(app.getHttpServer())
        .post(
          `/api/workshop/orders/${fixture.orderId}/tasks/${workshop_task_id}/line-items/${fixture.lineId}/return-staged`,
        )
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ returnLocationId: fixture.sourceLocationId, ...body });
    }

    it.each([
      ['part', false, 1, 1, 'STAGED'],
      ['part', true, 1, 2, 'PENDING_PICK'],
      ['full', false, 2, 0, 'CANCELLED'],
      ['full', true, 2, 2, 'PENDING_PICK'],
    ])(
      '%s return with stillNeeded=%s books stock, sets the line and writes the order history',
      async (_kind, stillNeeded, returned, lineQuantity, lineStatus) => {
        const response = await postReturn({ quantity: returned, stillNeeded });
        expect(response.status).toBe(200);

        const line = await fixture.prisma.workshopTaskLineItem.findFirstOrThrow(
          {
            where: { id: fixture.lineId },
          },
        );
        expect(line.quantity.toNumber()).toBe(lineQuantity);
        expect(line.part_execution_status).toBe(lineStatus);

        const stock = await fixture.prisma.inventoryStock.findFirstOrThrow({
          where: { id: fixture.stockId },
        });
        expect(stock.quantity_on_hand.toNumber()).toBe(returned);
        expect(stock.quantity_reserved.toNumber()).toBe(0);

        const history = await request(app.getHttpServer())
          .get('/api/audit-logs')
          .query({ entityType: 'WorkshopOrder', entityId: fixture.orderId })
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .expect(200);
        const entry = (
          history.body.data as Array<Record<string, unknown>>
        ).find((row) => row.source === 'workshop-part-return-staged');
        expect(entry).toMatchObject({
          before: { part_quantity: 2 },
          after: {
            part_quantity: lineQuantity,
            part_returned: returned,
            part_still_needed: stillNeeded,
          },
          actorUserId: expect.any(String),
          occurredAt: expect.any(String),
        });
      },
    );

    it('opens a still needed part again so it can be picked a second time', async () => {
      await postReturn({ quantity: 1, stillNeeded: true }).then((response) =>
        expect(response.status).toBe(200),
      );
      const availability = await request(app.getHttpServer())
        .get(`/api/workshop/orders/${fixture.orderId}/pick-availability`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .expect(200);
      expect(availability.body.lines).toEqual([
        expect.objectContaining({
          workshopTaskLineItemId: fixture.lineId,
          remaining: '1',
          shortage: '0',
        }),
      ]);

      await postPick(1).expect(201);
    });

    it('refuses a return without the answer and books nothing', async () => {
      const response = await postReturn({ quantity: 1 });
      expect(response.status).toBe(400);
      const stock = await fixture.prisma.inventoryStock.findFirstOrThrow({
        where: { id: fixture.stockId },
      });
      expect(stock.quantity_on_hand.toNumber()).toBe(0);
    });
  });

  describe('parts requisition sheets', () => {
    it('serializes appending to a draft vs mark-as-sent of it without deadlock (AUT-2781)', async () => {
      // Two pieces short of one: the appended sheet locks the reservation already on the draft.
      await fixture.prisma.workshopTaskLineItem.update({
        where: { id: fixture.lineId },
        data: { quantity: 2 },
      });
      const { purchaseOrder } = await createAllocatedPurchaseOrder(fixture);

      const [appendRes, sentRes] = await Promise.all([
        postOrder(fixture, {
          lineIds: [fixture.lineId],
          purchaseOrderId: purchaseOrder.body.id,
        }),
        markPurchaseOrderSent(fixture, purchaseOrder.body.id),
      ]);

      expect(sentRes.status).toBe(200);
      expect([201, 409]).toContain(appendRes.status);
      expect(
        await fixture.prisma.purchaseOrderItem.count({
          where: { purchase_order_id: purchaseOrder.body.id },
        }),
      ).toBe(appendRes.status === 201 ? 2 : 1);
    });

    it('builds a DRAFT make sheet with a REQUISITION slice', async () => {
      const response = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
      ]);

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        vehicleMakeBrandId: fixture.brandId,
        status: 'DRAFT',
      });
      expect(response.body.lines).toHaveLength(1);
      expect(response.body.lines[0]).toMatchObject({
        workshopTaskLineItemId: fixture.lineId,
        quantity: '1',
        status: 'OPEN',
      });

      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { workshop_task_line_item_id: fixture.lineId },
        });
      expect(reservation.kind).toBe('REQUISITION');
      expect(reservation.status).toBe('OPEN');
      expect(reservation.quantity).toEqual(new Prisma.Decimal('1'));

      const task = await fixture.prisma.workshopTask.findFirstOrThrow({
        where: { workshop_order_id: fixture.orderId },
      });
      expect(task.line_items_version).toBe(1);
    });

    it('rejects a make-sheet from a different vehicle make', async () => {
      const otherBrandName = `other-make-${Date.now()}`;
      const otherBrand = await fixture.prisma.brand.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          name: otherBrandName,
          normalized_name: otherBrandName.toLowerCase(),
          isVehicleMake: true,
        },
      });

      const response = await postRequisitionSheet(
        fixture,
        [{ lineId: fixture.lineId, quantity: 1 }],
        otherBrand.id,
      );

      expect(response.status).toBe(422);
      const reservationCount = await fixture.prisma.partsReservation.count({
        where: { workshop_task_line_item_id: fixture.lineId },
      });
      expect(reservationCount).toBe(0);
    });

    it('rejects a slice beyond the remaining shortage', async () => {
      const response = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 2 },
      ]);

      expect(response.status).toBe(409);
      const reservationCount = await fixture.prisma.partsReservation.count({
        where: { workshop_task_line_item_id: fixture.lineId },
      });
      expect(reservationCount).toBe(0);
    });

    it('rejects TECH sessions', async () => {
      const techIdentity = await createTechIdentity(fixture);

      const response = await request(app.getHttpServer())
        .post('/api/parts-requisitions')
        .set('Authorization', `Bearer ${techIdentity.authToken}`)
        .send({
          vehicleMakeBrandId: fixture.brandId,
          items: [{ workshopTaskLineItemId: fixture.lineId, quantity: 1 }],
        });

      expect(response.status).toBe(403);
    });

    it('rejects TECH sessions on the one-request order (AUT-2758)', async () => {
      const techIdentity = await createTechIdentity(fixture);

      const response = await request(app.getHttpServer())
        .post('/api/parts-requisitions/order')
        .set('Authorization', `Bearer ${techIdentity.authToken}`)
        .send({
          vendorId: fixture.vendorId,
          items: [
            {
              workshopTaskLineItemId: fixture.lineId,
              quantity: 1,
              unitCost: 10,
            },
          ],
        });

      expect(response.status).toBe(403);
      expect(await fixture.prisma.partsRequisition.count()).toBe(0);
    });

    it.each(['TECH', 'ACCOUNTING'] as const)(
      'rejects %s on the shortages list',
      async (role) => {
        const identity = await createTechIdentity(fixture, role);

        const response = await request(app.getHttpServer())
          .get('/api/parts-requisitions/shortages')
          .set('Authorization', `Bearer ${identity.authToken}`);

        expect(response.status).toBe(403);
      },
    );

    it('lists shortages with plate, customer and catalog link for a back-office role', async () => {
      const customer = await fixture.prisma.customer.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          type: 'COMPANY',
          company_name: 'Berger Transporte GmbH',
          first_name: 'Eva',
          last_name: 'Berger',
        },
      });
      await fixture.prisma.workshopOrder.update({
        where: { id: fixture.orderId },
        data: { customer_id: customer.id },
      });

      const response = await request(app.getHttpServer())
        .get('/api/parts-requisitions/shortages')
        .set('Authorization', `Bearer ${fixture.authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.data[0]).toEqual(
        expect.objectContaining({
          workshopTaskLineItemId: fixture.lineId,
          catalogItemId: fixture.catalogItemId,
          customerName: 'Berger Transporte GmbH (Eva Berger)',
        }),
      );
      expect(response.body.data[0]).toHaveProperty('plate');
    });

    it('rejects TECH on the purchase order detail and shows the job link to back office', async () => {
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
      ]);
      const created = await postCreatePurchaseOrder(fixture, sheet.body.id, [
        { reservationId: sheet.body.lines[0].reservationId, unitCost: 10.5 },
      ]);
      const url = `/api/purchase-orders/${created.body.id}`;

      const tech = await createTechIdentity(fixture, 'TECH');
      const denied = await request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tech.authToken}`);
      expect(denied.status).toBe(403);

      const allowed = await request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${fixture.authToken}`);
      expect(allowed.status).toBe(200);
      expect(allowed.body.items[0].job_reservation).toEqual(
        expect.objectContaining({ workshopOrderId: fixture.orderId }),
      );
    });

    it('creates one purchase order item per reservation slice with a confirmed unit cost', async () => {
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
      ]);
      const reservationId = sheet.body.lines[0].reservationId;

      const response = await postCreatePurchaseOrder(fixture, sheet.body.id, [
        { reservationId, unitCost: 10.5 },
      ]);

      expect(response.status).toBe(201);
      expect(response.body.status).toBe('DRAFT');
      expect(response.body.items).toHaveLength(1);
      expect(
        new Prisma.Decimal(response.body.items[0].quantity).toString(),
      ).toBe('1');
      expect(
        new Prisma.Decimal(response.body.items[0].unit_cost).toString(),
      ).toBe('10.5');

      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(reservation.purchase_order_item_id).toBe(
        response.body.items[0].id,
      );
      expect(reservation.status).toBe('OPEN');
    });

    it('does not collapse duplicate SKUs across jobs into one purchase order item', async () => {
      const task = await fixture.prisma.workshopTask.findFirstOrThrow({
        where: { workshop_order_id: fixture.orderId },
      });
      const catalogItem = await fixture.prisma.catalogItem.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          sku: `second-${Date.now()}`,
          name: 'Oil filter',
          cost_price: 4,
          retail_price: 8,
        },
      });
      const secondLine = await fixture.prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: catalogItem.sku,
          description: catalogItem.name,
          quantity: 2,
          unit_price: 8,
          catalog_item_id: catalogItem.id,
        },
      });

      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
        { lineId: secondLine.id, quantity: 2 },
      ]);
      expect(sheet.status).toBe(201);
      expect(sheet.body.lines).toHaveLength(2);

      const response = await postCreatePurchaseOrder(
        fixture,
        sheet.body.id,
        sheet.body.lines.map((line: { reservationId: string }) => ({
          reservationId: line.reservationId,
          unitCost: 3,
        })),
      );

      expect(response.status).toBe(201);
      expect(response.body.items).toHaveLength(2);

      const reservations = await fixture.prisma.partsReservation.findMany({
        where: {
          workshop_task_line_item_id: { in: [fixture.lineId, secondLine.id] },
        },
      });
      expect(
        reservations.every((reservation) => reservation.purchase_order_item_id),
      ).toBe(true);
    });

    it('receives a released and a reserved line in one step, the released one into the general bin (AUT-3284)', async () => {
      const tenantId = fixture.tenant.tenantId;
      const task = await fixture.prisma.workshopTask.findFirstOrThrow({
        where: { tenant_id: tenantId, workshop_order_id: fixture.orderId },
      });
      const catalogItem = await fixture.prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: `released-${Date.now()}`,
          name: 'Oil filter',
          cost_price: 4,
          retail_price: 8,
        },
      });
      const releasedLine = await fixture.prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: catalogItem.sku,
          description: catalogItem.name,
          quantity: 2,
          unit_price: 8,
          catalog_item_id: catalogItem.id,
        },
      });
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
        { lineId: releasedLine.id, quantity: 2 },
      ]);
      const created = await postCreatePurchaseOrder(
        fixture,
        sheet.body.id,
        sheet.body.lines.map((line: { reservationId: string }) => ({
          reservationId: line.reservationId,
          unitCost: 3,
        })),
      );
      expect(created.status).toBe(201);
      await request(app.getHttpServer())
        .post(
          `/api/workshop/orders/${fixture.orderId}/pick-lines/${releasedLine.id}/release-ordered`,
        )
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .expect(201);

      const detail = await request(app.getHttpServer())
        .get(`/api/purchase-orders/${created.body.id}`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .expect(200);
      const items = detail.body.items as Array<{
        id: string;
        catalog_item_id: string;
        quantity: string | number;
        job_reservation: { status: string };
      }>;
      expect(
        items.find((item) => item.catalog_item_id === catalogItem.id)
          ?.job_reservation.status,
      ).toBe('CANCELLED');

      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${created.body.id}/receive`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          items: items.map((item) => ({
            itemId: item.id,
            quantity: Number(item.quantity),
          })),
        })
        .expect(201);

      const ledger = await fixture.prisma.inventoryTransaction.findMany({
        where: {
          tenant_id: tenantId,
          reference_id: created.body.order_number,
        },
        include: { location: true },
      });
      expect(ledger).toHaveLength(2);
      const freeRow = ledger.find((row) => row.item_id === catalogItem.id);
      expect(freeRow?.location.code).toMatch(/-GEN$/);
      expect(freeRow?.parts_reservation_id).toBeNull();
      const reservedRow = ledger.find((row) => row.id !== freeRow?.id);
      expect(reservedRow?.parts_reservation_id).not.toBeNull();
    });

    it('orders in one transaction: a rejected order leaves no requisition and the line stays a shortage (AUT-2758)', async () => {
      const unknownVendor = '00000000-0000-4000-8000-000000000000';
      const rejected = await request(app.getHttpServer())
        .post('/api/parts-requisitions/order')
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          vendorId: unknownVendor,
          items: [
            {
              workshopTaskLineItemId: fixture.lineId,
              quantity: 1,
              unitCost: 10,
            },
          ],
        });
      expect(rejected.status).toBe(404);
      expect(await fixture.prisma.partsRequisition.count()).toBe(0);
      expect(
        await fixture.prisma.partsReservation.count({
          where: { workshop_task_line_item_id: fixture.lineId },
        }),
      ).toBe(0);
      const shortages = await request(app.getHttpServer())
        .get('/api/parts-requisitions/shortages')
        .set('Authorization', `Bearer ${fixture.authToken}`);
      expect(
        shortages.body.data.map(
          (row: { workshopTaskLineItemId: string }) =>
            row.workshopTaskLineItemId,
        ),
      ).toContain(fixture.lineId);

      // The original symptom: after a rejected order the free stock must be pickable (no 422 WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE).
      const picked = await request(app.getHttpServer())
        .post(`/api/workshop/orders/${fixture.orderId}/pick-parts`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          destinationLocationId: fixture.stagingLocationId,
          items: [
            {
              workshopTaskLineItemId: fixture.lineId,
              quantity: 1,
              sourceLocationId: fixture.sourceLocationId,
            },
          ],
        });
      expect(picked.status).toBe(201);
      expect(JSON.stringify(picked.body)).not.toContain(
        'WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE',
      );
    });

    it('orders any brand from a supplier without brands, warns for another brand and books it once confirmed (AUT-4351)', async () => {
      const { prisma, tenant, catalogItemId, vendorId, lineId } = fixture;
      const brand = (name: string) =>
        prisma.brand.create({
          data: {
            tenant_id: tenant.tenantId,
            name,
            normalized_name: name.toLowerCase(),
          },
        });
      const partBrand = await brand(`Part-${Date.now()}`);
      const otherBrand = await brand(`Other-${Date.now()}`);
      const part = await prisma.catalogItem.update({
        where: { id: catalogItemId },
        data: { brand_id: partBrand.id },
      });
      const order = (confirmOtherBrands?: boolean) =>
        request(app.getHttpServer())
          .post('/api/parts-requisitions/order')
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .send({
            vendorId,
            confirmOtherBrands,
            items: [
              { workshopTaskLineItemId: lineId, quantity: 1, unitCost: 10 },
            ],
          });
      const assign = (supportedBrandId: number) =>
        prisma.vendor.update({
          where: { id: vendorId },
          data: { supportedBrands: { set: [{ id: supportedBrandId }] } },
        });

      await assign(otherBrand.id);
      const refused = await order();
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        code: 'VENDOR_BRAND_NOT_SUPPORTED',
        brandName: partBrand.name,
        itemNo: part.sku,
      });
      expect(await prisma.purchaseOrder.count()).toBe(0);
      expect((await order(true)).status).toBe(201);

      // A matching brand and a supplier without brands order without any confirmation.
      for (const supportedBrands of [[{ id: partBrand.id }], []]) {
        await prisma.vendor.update({
          where: { id: vendorId },
          data: { supportedBrands: { set: supportedBrands } },
        });
        const direct = await request(app.getHttpServer())
          .post('/api/purchase-orders')
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .send({ vendorId, items: [{ catalogItemId, quantity: 1 }] });
        expect(direct.status).toBe(201);
      }
    });

    it('orders lines of two vehicle makes on one purchase order, one sheet per make (AUT-2781)', async () => {
      const second = await addSecondMakeLine(fixture);

      const ordered = await postOrder(fixture, {
        lineIds: [fixture.lineId, second.lineId],
      });

      expect(ordered.status).toBe(201);
      expect(ordered.body.items).toHaveLength(2);
      expect(await fixture.prisma.purchaseOrder.count()).toBe(1);
      const sheets = await fixture.prisma.partsRequisition.findMany();
      expect(sheets.map((sheet) => sheet.vehicle_make_brand_id).sort()).toEqual(
        [fixture.brandId, second.brandId].sort(),
      );
      const detail = await request(app.getHttpServer())
        .get(`/api/purchase-orders/${ordered.body.id}`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .expect(200);
      expect(
        detail.body.items.map(
          (item: { job_reservation: { plate: string | null } }) =>
            item.job_reservation.plate,
        ),
      ).toEqual(expect.arrayContaining(['W-FIRST', 'W-SECOND']));
    });

    it('appends shortages to an open draft of the same vendor without a second order (AUT-2781)', async () => {
      const second = await addSecondMakeLine(fixture);
      const draft = await postOrder(fixture, { lineIds: [fixture.lineId] });

      const appended = await postOrder(fixture, {
        lineIds: [second.lineId],
        purchaseOrderId: draft.body.id,
      });

      expect(appended.status).toBe(201);
      expect(appended.body.id).toBe(draft.body.id);
      expect(
        appended.body.items.map((item: { line_no: number }) => item.line_no),
      ).toEqual([0, 1]);
      expect(await fixture.prisma.purchaseOrder.count()).toBe(1);
      const linked = await fixture.prisma.partsReservation.findMany({
        where: { purchase_order_item: { purchase_order_id: draft.body.id } },
      });
      expect(linked).toHaveLength(2);
    });

    it('refuses to append to a sent order or another vendor and keeps the shortage (AUT-2781)', async () => {
      const second = await addSecondMakeLine(fixture);
      const draft = await postOrder(fixture, { lineIds: [fixture.lineId] });
      const otherVendor = await fixture.prisma.vendor.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          name: 'Other vendor',
          account_number: `OTHER-${Date.now()}`,
        },
      });

      const wrongVendor = await postOrder(fixture, {
        lineIds: [second.lineId],
        purchaseOrderId: draft.body.id,
        vendorId: otherVendor.id,
      });
      expect(wrongVendor.status).toBe(422);

      await markPurchaseOrderSent(fixture, draft.body.id);
      const sent = await postOrder(fixture, {
        lineIds: [second.lineId],
        purchaseOrderId: draft.body.id,
      });
      expect(sent.status).toBe(409);

      expect(
        await fixture.prisma.partsReservation.count({
          where: { workshop_task_line_item_id: second.lineId },
        }),
      ).toBe(0);
    });

    it('does not append to a draft of another site or tenant (AUT-2781)', async () => {
      const second = await addSecondMakeLine(fixture);
      const otherSite = await fixture.prisma.storageLocation.findFirstOrThrow({
        where: { id: await createOtherSiteBin(fixture) },
      });
      const otherSiteDraft = await fixture.prisma.purchaseOrder.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          site_id: otherSite.site_id,
          vendor_id: fixture.vendorId,
          order_number: `OTHER-SITE-${Date.now()}`,
        },
      });
      const foreign = await createReservationFixture('parts-append-foreign');
      createdTenants.push(foreign.tenant);
      const foreignDraft = await postOrder(foreign, {
        lineIds: [foreign.lineId],
      });

      for (const purchaseOrderId of [otherSiteDraft.id, foreignDraft.body.id]) {
        const response = await postOrder(fixture, {
          lineIds: [second.lineId],
          purchaseOrderId,
        });
        expect(response.status).toBe(404);
      }
      expect(await fixture.prisma.partsRequisition.count()).toBe(0);
    });

    it('proposes the vendor last ordered from for a shortage (AUT-2781)', async () => {
      const second = await addSecondMakeLine(fixture);
      await postOrder(fixture, { lineIds: [fixture.lineId] });

      const shortages = await getShortages(fixture);

      expect(shortages.body.data).toEqual([
        expect.objectContaining({
          workshopTaskLineItemId: second.lineId,
          suggestedVendorIds: [fixture.vendorId],
        }),
      ]);
    });

    it('orders a shortage in one request and links the slice to the new purchase order item (AUT-2758)', async () => {
      const ordered = await request(app.getHttpServer())
        .post('/api/parts-requisitions/order')
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          vendorId: fixture.vendorId,
          items: [
            {
              workshopTaskLineItemId: fixture.lineId,
              quantity: 1,
              unitCost: 10.5,
            },
          ],
        });
      expect(ordered.status).toBe(201);
      expect(ordered.body.items).toHaveLength(1);
      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { workshop_task_line_item_id: fixture.lineId },
        });
      expect(reservation.purchase_order_item_id).toBe(ordered.body.items[0].id);
    });

    it('names part, job and purchase order when a line was already ordered (AUT-2784)', async () => {
      const order = () =>
        request(app.getHttpServer())
          .post('/api/parts-requisitions/order')
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .send({
            vendorId: fixture.vendorId,
            items: [
              {
                workshopTaskLineItemId: fixture.lineId,
                quantity: 1,
                unitCost: 10,
              },
            ],
          });
      const first = await order();
      expect(first.status).toBe(201);

      const second = await order();

      const line = await fixture.prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: fixture.lineId },
      });
      const workshopOrder = await fixture.prisma.workshopOrder.findFirstOrThrow(
        {
          where: { id: fixture.orderId },
        },
      );
      const expected = {
        itemNo: line.item_no,
        workshopOrderNumber: workshopOrder.order_number,
        orderNumber: first.body.order_number,
      };
      expect(second.status).toBe(409);
      expect(second.body).toMatchObject({
        code: 'SHORTAGE_ALREADY_ORDERED',
        ...expected,
        alreadyOrdered: [{ ...expected, purchaseOrderId: first.body.id }],
      });
      expect(await fixture.prisma.partsRequisition.count()).toBe(1);
    });

    it('names the parts of every make that were already ordered (AUT-2781)', async () => {
      const second = await addSecondMakeLine(fixture);
      const lineIds = [fixture.lineId, second.lineId];
      expect((await postOrder(fixture, { lineIds })).status).toBe(201);

      const refused = await postOrder(fixture, { lineIds });

      expect(refused.status).toBe(409);
      expect(refused.body.alreadyOrdered).toHaveLength(2);
    });

    it('rejects an unreasonable unit cost before anything is created (AUT-2758)', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/parts-requisitions/order')
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          vendorId: fixture.vendorId,
          items: [
            {
              workshopTaskLineItemId: fixture.lineId,
              quantity: 1,
              unitCost: 99999999999,
            },
          ],
        });
      expect(response.status).toBe(400);
      expect(await fixture.prisma.partsRequisition.count()).toBe(0);
    });

    it('rejects a string unit cost before creating a purchase order', async () => {
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
      ]);

      const response = await request(app.getHttpServer())
        .post(`/api/parts-requisitions/${sheet.body.id}/create-purchase-order`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          vendorId: fixture.vendorId,
          items: [
            {
              reservationId: sheet.body.lines[0].reservationId,
              unitCost: '',
            },
          ],
        });

      expect(response.status).toBe(400);
      const purchaseOrderCount = await fixture.prisma.purchaseOrder.count();
      expect(purchaseOrderCount).toBe(0);
    });

    it('rejects relinking a reservation slice to a second purchase order', async () => {
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
      ]);
      const reservationId = sheet.body.lines[0].reservationId;

      const first = await postCreatePurchaseOrder(fixture, sheet.body.id, [
        { reservationId, unitCost: 10 },
      ]);
      expect(first.status).toBe(201);

      const second = await postCreatePurchaseOrder(fixture, sheet.body.id, [
        { reservationId, unitCost: 10 },
      ]);
      expect(second.status).toBe(409);
    });

    it('marks the requisition ORDERED when the purchase order is sent', async () => {
      const { sheet, reservationId, purchaseOrder } =
        await createAllocatedPurchaseOrder(fixture);
      expect(purchaseOrder.status).toBe(201);

      await markPurchaseOrderSent(fixture, purchaseOrder.body.id);

      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(reservation.status).toBe('ORDERED');

      const requisition =
        await fixture.prisma.partsRequisition.findFirstOrThrow({
          where: { id: sheet.body.id },
        });
      expect(requisition.status).toBe('ORDERED');
    });

    it('accepts unitCost: 0 JSON number and rejects empty items array', async () => {
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
      ]);
      const reservationId = sheet.body.lines[0].reservationId;

      // Empty items array -> 400
      const emptyRes = await request(app.getHttpServer())
        .post(`/api/parts-requisitions/${sheet.body.id}/create-purchase-order`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ vendorId: fixture.vendorId, items: [] });
      expect(emptyRes.status).toBe(400);

      // unitCost: 0 -> 201
      const zeroCostRes = await postCreatePurchaseOrder(
        fixture,
        sheet.body.id,
        [{ reservationId, unitCost: 0 }],
      );
      expect(zeroCostRes.status).toBe(201);
      expect(
        new Prisma.Decimal(zeroCostRes.body.items[0].unit_cost).toString(),
      ).toBe('0');
    });

    it('raises a purchase order item linked to a reservation slice and keeps the job quantity (AUT-3293)', async () => {
      const { reservationId, purchaseOrder } =
        await createAllocatedPurchaseOrder(fixture);
      expect(purchaseOrder.status).toBe(201);
      const itemId = purchaseOrder.body.items[0].id;

      // PATCH quantity 1 -> 5: the surplus is bought for stock
      const patchRes = await request(app.getHttpServer())
        .patch(`/api/purchase-orders/${purchaseOrder.body.id}/items/${itemId}`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ quantity: 5 });

      expect(patchRes.status).toBe(200);

      // Reservation quantity remains 1
      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(new Prisma.Decimal(reservation.quantity).toString()).toBe('1');
    });

    it('rejects DELETE on a linked SENT purchase order item with 409 and keeps the FK intact', async () => {
      const { reservationId, purchaseOrder } =
        await createAllocatedPurchaseOrder(fixture);
      const itemId = purchaseOrder.body.items[0].id;

      await markPurchaseOrderSent(fixture, purchaseOrder.body.id);

      const deleteRes = await request(app.getHttpServer())
        .delete(`/api/purchase-orders/${purchaseOrder.body.id}/items/${itemId}`)
        .set('Authorization', `Bearer ${fixture.authToken}`);

      expect(deleteRes.status).toBe(409);

      // Reservation FK remains intact
      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(reservation.purchase_order_item_id).toBe(itemId);
    });

    it('deletes a DRAFT purchase order: cancels unreceived reservations, unlinks FK, and updates requisition status', async () => {
      const { sheet, reservationId, purchaseOrder } =
        await createAllocatedPurchaseOrder(fixture);

      const deleteRes = await request(app.getHttpServer())
        .delete(`/api/purchase-orders/${purchaseOrder.body.id}`)
        .set('Authorization', `Bearer ${fixture.authToken}`);

      expect(deleteRes.status).toBe(200);

      // Reservation slice is cancelled and FK is nulled
      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(reservation.status).toBe('CANCELLED');
      expect(reservation.purchase_order_item_id).toBeNull();

      // Since every slice in sheet is cancelled, requisition becomes CANCELLED
      const requisition =
        await fixture.prisma.partsRequisition.findFirstOrThrow({
          where: { id: sheet.body.id },
        });
      expect(requisition.status).toBe('CANCELLED');
    });

    it('serializes concurrent mark-as-sent vs DRAFT delete: one 200 and one 409 without deadlock', async () => {
      const { purchaseOrder } = await createAllocatedPurchaseOrder(fixture);

      const [sentRes, deleteRes] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/purchase-orders/${purchaseOrder.body.id}/mark-as-sent`)
          .set('Authorization', `Bearer ${fixture.authToken}`),
        request(app.getHttpServer())
          .delete(`/api/purchase-orders/${purchaseOrder.body.id}`)
          .set('Authorization', `Bearer ${fixture.authToken}`),
      ]);

      const statuses = [sentRes.status, deleteRes.status].sort();
      expect(statuses).toEqual([200, 409]);
    });

    it('serializes concurrent unitCost PATCH vs receive: one succeeds and one 409, receipt cost_basis is preserved', async () => {
      const { purchaseOrder } = await createAllocatedPurchaseOrder(fixture);
      const itemId = purchaseOrder.body.items[0].id;

      // Mark as sent so it can receive
      await markPurchaseOrderSent(fixture, purchaseOrder.body.id);

      const catalogItem = await fixture.prisma.catalogItem.findFirstOrThrow({
        where: { workshop_task_line_items: { some: { id: fixture.lineId } } },
      });

      const [patchRes, receiveRes] = await Promise.all([
        request(app.getHttpServer())
          .patch(
            `/api/purchase-orders/${purchaseOrder.body.id}/items/${itemId}`,
          )
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .send({ unitCost: 25 }),
        request(app.getHttpServer())
          .post(`/api/purchase-orders/${purchaseOrder.body.id}/receive`)
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .send({
            items: [{ itemId, quantity: 1 }],
          }),
      ]);

      if (patchRes.status === 409) {
        // Receive won the row lock; cost basis must reflect pre-receive unit_cost.
        expect(receiveRes.status).toBeGreaterThanOrEqual(200);
        expect(receiveRes.status).toBeLessThan(300);
        const txRecord =
          await fixture.prisma.inventoryTransaction.findFirstOrThrow({
            where: { item_id: catalogItem.id, type: 'PURCHASE_RECEIPT' },
          });
        expect(txRecord.cost_basis?.toString()).toBe('10');
        return;
      }

      // Patch won the lock first; receive must still complete without server errors.
      expect(patchRes.status).toBe(200);
      expect(receiveRes.status).toBeGreaterThanOrEqual(200);
      expect(receiveRes.status).toBeLessThan(300);
    });

    it('receives an allocated slice into the job tote and stages it', async () => {
      const { reservationId, purchaseOrder } =
        await createAllocatedPurchaseOrder(fixture);
      const purchaseOrderId = purchaseOrder.body.id;
      const poItemId = purchaseOrder.body.items[0].id;

      await markPurchaseOrderSent(fixture, purchaseOrderId);

      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${purchaseOrderId}/receive`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ items: [{ itemId: poItemId, quantity: 1 }] })
        .expect(201);

      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(reservation.status).toBe('STAGED');
      expect(reservation.quantity_received).toEqual(new Prisma.Decimal(1));
      expect(reservation.quantity_staged).toEqual(new Prisma.Decimal(1));
      expect(reservation.tote_cost_basis).toEqual(new Prisma.Decimal(10));
      expect(reservation.location_id).toBe(fixture.stagingLocationId);

      const toteStock = await fixture.prisma.inventoryStock.findFirstOrThrow({
        where: {
          catalog_item_id: fixture.catalogItemId,
          location_id: fixture.stagingLocationId,
        },
      });
      expect(toteStock.quantity_on_hand).toEqual(new Prisma.Decimal(1));

      const ledger = await fixture.prisma.inventoryTransaction.findFirstOrThrow(
        {
          where: { parts_reservation_id: reservationId },
        },
      );
      expect(ledger.type).toBe('PURCHASE_RECEIPT');
      expect(ledger.location_id).toBe(fixture.stagingLocationId);
    });

    it('does not ask to put back ordered parts that arrive before the appointment (AUT-4079)', async () => {
      await fixture.prisma.workshopOrder.update({
        where: { id: fixture.orderId },
        data: {
          status: 'SCHEDULED',
          scheduled_start_at: new Date(Date.now() + 30 * 24 * 3_600_000),
        },
      });
      await stageAllocatedReservation(fixture);

      const queue = await request(app.getHttpServer())
        .get('/api/workshop/pick-list')
        .query({ pageSize: 100 })
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .expect(200);

      expect(queue.body.data).toEqual([]);
    });

    it('consumes a staged slice and records WORKSHOP_CONSUMPTION', async () => {
      const reservationId = await stageAllocatedReservation(fixture);

      await request(app.getHttpServer())
        .post(`/api/parts-reservations/${reservationId}/consume`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ quantity: 1 })
        .expect(201);

      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(reservation.status).toBe('FULFILLED');
      expect(reservation.quantity_consumed).toEqual(new Prisma.Decimal(1));
      expect(reservation.quantity_staged).toEqual(new Prisma.Decimal(0));

      const consumption =
        await fixture.prisma.inventoryTransaction.findFirstOrThrow({
          where: {
            parts_reservation_id: reservationId,
            type: 'WORKSHOP_CONSUMPTION',
          },
        });
      expect(consumption.quantity).toEqual(new Prisma.Decimal(-1));
      expect(consumption.cost_basis).toEqual(new Prisma.Decimal(10));
    });

    it('serializes concurrent consume vs release of last staged qty', async () => {
      const reservationId = await stageAllocatedReservation(fixture);

      const responses = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/parts-reservations/${reservationId}/consume`)
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .send({ quantity: 1 }),
        request(app.getHttpServer())
          .post(`/api/parts-reservations/${reservationId}/release`)
          .set('Authorization', `Bearer ${fixture.authToken}`)
          .send({ returnLocationId: fixture.sourceLocationId }),
      ]);

      const success = responses.filter(
        (response) => response.status === 200 || response.status === 201,
      );
      const failures = responses.filter((response) => response.status >= 400);
      expect(success).toHaveLength(1);
      expect(failures).toHaveLength(1);
      expect([400, 409, 422]).toContain(failures[0].status);

      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      const toteStock = await fixture.prisma.inventoryStock.findFirstOrThrow({
        where: {
          catalog_item_id: fixture.catalogItemId,
          location_id: fixture.stagingLocationId,
        },
      });
      expect(toteStock.quantity_on_hand).toEqual(reservation.quantity_staged);
    });

    it('keeps line quantity when releasing one sibling slice', async () => {
      await fixture.prisma.workshopTaskLineItem.update({
        where: { id: fixture.lineId },
        data: { quantity: 2 },
      });
      await fixture.prisma.inventoryStock.update({
        where: { id: fixture.stockId },
        data: { quantity_on_hand: 2 },
      });

      const first = await postReservation(
        fixture.authToken,
        fixture.lineId,
        fixture.sourceLocationId,
      );
      const second = await postReservation(
        fixture.authToken,
        fixture.lineId,
        fixture.sourceLocationId,
      );
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);

      await request(app.getHttpServer())
        .post(`/api/parts-reservations/${first.body.id}/release`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({})
        .expect(201);

      const line = await fixture.prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: fixture.lineId },
      });
      expect(line.quantity).toEqual(new Prisma.Decimal(2));
      expect(line.part_execution_status).toBe('PENDING_PICK');

      const sibling = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: second.body.id },
      });
      expect(sibling.status).toBe('OPEN');
    });

    it('reports a requisition without purchase order as requested, not ordered (AUT-4112)', async () => {
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
      ]);
      expect(sheet.status).toBe(201);

      await expectPickAvailability(fixture, {
        ordered: '1',
        requested: '1',
        purchaseOrder: null,
      });
    });

    it('keeps a partially received slice ORDERED until the receipt is complete', async () => {
      // Partial receipts are fractional, so the item must not be counted in whole pieces.
      await fixture.prisma.catalogItem.update({
        where: { id: fixture.catalogItemId },
        data: { unit: 'l' },
      });
      const { reservationId, purchaseOrder } =
        await createAllocatedPurchaseOrder(fixture);
      const purchaseOrderId = purchaseOrder.body.id;
      const poItemId = purchaseOrder.body.items[0].id;

      // AUT-4112: a draft order is not ordered yet.
      await expectPickAvailability(fixture, {
        ordered: '1',
        requested: '1',
        purchaseOrder: null,
      });

      await markPurchaseOrderSent(fixture, purchaseOrderId);

      await expectPickAvailability(fixture, {
        ordered: '1',
        requested: '0',
        purchaseOrder: expect.objectContaining({ id: purchaseOrderId }),
      });

      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${purchaseOrderId}/receive`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ items: [{ itemId: poItemId, quantity: 0.5 }] })
        .expect(201);

      const partial = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: reservationId },
      });
      expect(partial.status).toBe('ORDERED');
      expect(partial.quantity_received).toEqual(new Prisma.Decimal('0.5'));
      expect(partial.tote_cost_basis).toEqual(new Prisma.Decimal(10));

      // AUT-4112: the delivered half is no longer on order.
      const deliveryDay = new Date().toISOString().slice(0, 10);
      await fixture.prisma.purchaseOrder.update({
        where: { id: purchaseOrderId },
        data: { expected_delivery_date: new Date(deliveryDay) },
      });
      await expectPickAvailability(fixture, {
        remaining: '0.5',
        ordered: '0.5',
        requested: '0',
        purchaseOrder: expect.objectContaining({
          id: purchaseOrderId,
          expectedDeliveryDate: deliveryDay,
        }),
      });

      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${purchaseOrderId}/receive`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ items: [{ itemId: poItemId, quantity: 0.5 }] })
        .expect(201);

      const complete = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: reservationId },
      });
      expect(complete.status).toBe('STAGED');
      expect(complete.quantity_received).toEqual(new Prisma.Decimal(1));
      expect(complete.quantity_staged).toEqual(new Prisma.Decimal(1));
    });

    it('receives a released slice as free stock into the given locationId', async () => {
      const { reservationId, purchaseOrder } =
        await createAllocatedPurchaseOrder(fixture);
      const purchaseOrderId = purchaseOrder.body.id;
      const poItemId = purchaseOrder.body.items[0].id;

      await markPurchaseOrderSent(fixture, purchaseOrderId);

      await fixture.prisma.partsReservation.update({
        where: { id: reservationId },
        data: { status: 'CANCELLED', detached_at: new Date() },
      });

      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${purchaseOrderId}/receive`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          items: [
            {
              itemId: poItemId,
              quantity: 1,
              locationId: fixture.sourceLocationId,
            },
          ],
        })
        .expect(201);

      const reservation =
        await fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId },
        });
      expect(reservation.quantity_received).toEqual(new Prisma.Decimal(0));
      expect(reservation.quantity_staged).toEqual(new Prisma.Decimal(0));

      const freeStock = await fixture.prisma.inventoryStock.findFirstOrThrow({
        where: {
          catalog_item_id: fixture.catalogItemId,
          location_id: fixture.sourceLocationId,
        },
      });
      expect(freeStock.quantity_on_hand).toEqual(new Prisma.Decimal(2));
    });

    it("two jobs, same SKU, two PO items: receiving one item stages only that job's tote", async () => {
      // Second job with its own staging tote, same catalog item
      const site = await fixture.prisma.site.findFirstOrThrow({
        where: { code: 'MAIN' },
      });
      const stagingTote2 = await fixture.prisma.storageLocation.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          site_id: site.id,
          code: `TOTE2-${Date.now()}`,
          name: 'Staging tote 2',
          type: 'staging_tote',
        },
      });
      const vehicle2 = await fixture.prisma.vehicle.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          make: 'Toyota',
          model: 'Corolla',
          year: 2021,
          make_brand_id: fixture.brandId,
        },
      });
      const order2 = await fixture.prisma.workshopOrder.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          order_number: `ORDER2-${Date.now()}`,
          site_id: site.id,
          vehicle_id: vehicle2.id,
          staging_location_id: stagingTote2.id,
          status: 'IN_PROGRESS',
          odometer: 10000,
          fuel_level: 50,
        },
      });
      const task2 = await fixture.prisma.workshopTask.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          workshop_order_id: order2.id,
          title: 'Replace pads job 2',
        },
      });
      const line2 = await fixture.prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          workshop_task_id: task2.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: 'SKU-SHARED',
          description: 'Shared SKU part',
          quantity: 1,
          unit_price: 20,
          catalog_item_id: fixture.catalogItemId,
        },
      });

      // Both jobs on one requisition sheet
      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
        { lineId: line2.id, quantity: 1 },
      ]);
      expect(sheet.status).toBe(201);
      expect(sheet.body.lines).toHaveLength(2);

      const reservationId1 = getReservationIdForLine(
        sheet.body.lines,
        fixture.lineId,
      );
      const reservationId2 = getReservationIdForLine(
        sheet.body.lines,
        line2.id,
      );

      const purchaseOrder = await postCreatePurchaseOrder(
        fixture,
        sheet.body.id,
        sheet.body.lines.map((l: { reservationId: string }) => ({
          reservationId: l.reservationId,
          unitCost: 10,
        })),
      );
      expect(purchaseOrder.status).toBe(201);
      expect(purchaseOrder.body.items).toHaveLength(2);

      // Resolve poItemId for reservation 1 via DB (API response doesn't include parts_reservation_id)
      const res1Db = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: reservationId1 },
        select: { purchase_order_item_id: true },
      });
      const poItemId1 = res1Db.purchase_order_item_id!;

      await markPurchaseOrderSent(fixture, purchaseOrder.body.id);

      // Receive only item 1 (qty 1)
      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${purchaseOrder.body.id}/receive`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({ items: [{ itemId: poItemId1, quantity: 1 }] })
        .expect(201);

      // Reservation 1: STAGED in tote 1
      const res1 = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: reservationId1 },
      });
      expect(res1.status).toBe('STAGED');
      expect(res1.quantity_received).toEqual(new Prisma.Decimal(1));
      expect(res1.location_id).toBe(fixture.stagingLocationId);

      // Reservation 2: still ORDERED, nothing staged
      const res2 = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: reservationId2 },
      });
      expect(res2.status).toBe('ORDERED');
      expect(res2.quantity_received).toEqual(new Prisma.Decimal(0));
      expect(res2.location_id).toBeNull();

      // Tote 2 has no stock
      const tote2Stock = await fixture.prisma.inventoryStock.findFirst({
        where: {
          catalog_item_id: fixture.catalogItemId,
          location_id: stagingTote2.id,
        },
      });
      expect(tote2Stock).toBeNull();
    });

    it('reversed PO-item order in receive payload: no deadlock, each unit attributed once', async () => {
      // Second job with its own staging tote, same catalog item
      const site = await fixture.prisma.site.findFirstOrThrow({
        where: { code: 'MAIN' },
      });
      const stagingTote2 = await fixture.prisma.storageLocation.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          site_id: site.id,
          code: `TOTE-REV-${Date.now()}`,
          name: 'Staging tote rev',
          type: 'staging_tote',
        },
      });
      const vehicle2 = await fixture.prisma.vehicle.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          make: 'Toyota',
          model: 'Corolla',
          year: 2022,
          make_brand_id: fixture.brandId,
        },
      });
      const order2 = await fixture.prisma.workshopOrder.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          order_number: `ORDER-REV-${Date.now()}`,
          site_id: site.id,
          vehicle_id: vehicle2.id,
          staging_location_id: stagingTote2.id,
          status: 'IN_PROGRESS',
          odometer: 5000,
          fuel_level: 80,
        },
      });
      const task2 = await fixture.prisma.workshopTask.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          workshop_order_id: order2.id,
          title: 'Replace pads rev',
        },
      });
      const line2 = await fixture.prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: fixture.tenant.tenantId,
          workshop_task_id: task2.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: 'SKU-SHARED-REV',
          description: 'Shared SKU rev',
          quantity: 1,
          unit_price: 20,
          catalog_item_id: fixture.catalogItemId,
        },
      });

      const sheet = await postRequisitionSheet(fixture, [
        { lineId: fixture.lineId, quantity: 1 },
        { lineId: line2.id, quantity: 1 },
      ]);
      expect(sheet.status).toBe(201);

      const purchaseOrder = await postCreatePurchaseOrder(
        fixture,
        sheet.body.id,
        sheet.body.lines.map((l: { reservationId: string }) => ({
          reservationId: l.reservationId,
          unitCost: 10,
        })),
      );
      expect(purchaseOrder.status).toBe(201);

      const reservationId1 = getReservationIdForLine(
        sheet.body.lines,
        fixture.lineId,
      );
      const reservationId2 = getReservationIdForLine(
        sheet.body.lines,
        line2.id,
      );

      // Resolve poItemIds via DB (API response doesn't include parts_reservation_id)
      const [resDb1, resDb2] = await Promise.all([
        fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId1 },
          select: { purchase_order_item_id: true },
        }),
        fixture.prisma.partsReservation.findFirstOrThrow({
          where: { id: reservationId2 },
          select: { purchase_order_item_id: true },
        }),
      ]);
      const poItem1Id = resDb1.purchase_order_item_id!;
      const poItem2Id = resDb2.purchase_order_item_id!;

      await markPurchaseOrderSent(fixture, purchaseOrder.body.id);

      // Send items in REVERSED order (poItem2 first, poItem1 second)
      const receiveRes = await request(app.getHttpServer())
        .post(`/api/purchase-orders/${purchaseOrder.body.id}/receive`)
        .set('Authorization', `Bearer ${fixture.authToken}`)
        .send({
          items: [
            { itemId: poItem2Id, quantity: 1 },
            { itemId: poItem1Id, quantity: 1 },
          ],
        });

      // No deadlock — must succeed with 2xx
      expect(receiveRes.status).toBeGreaterThanOrEqual(200);
      expect(receiveRes.status).toBeLessThan(300);

      // Both reservations staged, each in their own tote
      const res1 = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: reservationId1 },
      });
      expect(res1.status).toBe('STAGED');
      expect(res1.quantity_received).toEqual(new Prisma.Decimal(1));
      expect(res1.location_id).toBe(fixture.stagingLocationId);

      const res2 = await fixture.prisma.partsReservation.findFirstOrThrow({
        where: { id: reservationId2 },
      });
      expect(res2.status).toBe('STAGED');
      expect(res2.quantity_received).toEqual(new Prisma.Decimal(1));
      expect(res2.location_id).toBe(stagingTote2.id);

      // Each tote has exactly 1 unit
      const tote1Stock = await fixture.prisma.inventoryStock.findFirstOrThrow({
        where: {
          catalog_item_id: fixture.catalogItemId,
          location_id: fixture.stagingLocationId,
        },
      });
      expect(tote1Stock.quantity_on_hand).toEqual(new Prisma.Decimal(1));

      const tote2Stock = await fixture.prisma.inventoryStock.findFirstOrThrow({
        where: {
          catalog_item_id: fixture.catalogItemId,
          location_id: stagingTote2.id,
        },
      });
      expect(tote2Stock.quantity_on_hand).toEqual(new Prisma.Decimal(1));
    });
  });

  async function postRequisitionSheet(
    reservationFixture: ReservationFixture,
    selections: { lineId: string; quantity: number }[],
    brandId: number = reservationFixture.brandId,
  ) {
    return request(app.getHttpServer())
      .post('/api/parts-requisitions')
      .set('Authorization', `Bearer ${reservationFixture.authToken}`)
      .send({
        vehicleMakeBrandId: brandId,
        items: selections.map((selection) => ({
          workshopTaskLineItemId: selection.lineId,
          quantity: selection.quantity,
        })),
      });
  }

  function getShortages(reservationFixture: ReservationFixture) {
    return request(app.getHttpServer())
      .get('/api/parts-requisitions/shortages')
      .set('Authorization', `Bearer ${reservationFixture.authToken}`)
      .expect(200);
  }

  function postOrder(
    reservationFixture: ReservationFixture,
    options: {
      lineIds: string[];
      vendorId?: string;
      purchaseOrderId?: string;
    },
  ) {
    return request(app.getHttpServer())
      .post('/api/parts-requisitions/order')
      .set('Authorization', `Bearer ${reservationFixture.authToken}`)
      .send({
        vendorId: options.vendorId ?? reservationFixture.vendorId,
        purchaseOrderId: options.purchaseOrderId,
        items: options.lineIds.map((workshopTaskLineItemId) => ({
          workshopTaskLineItemId,
          quantity: 1,
          unitCost: 10,
        })),
      });
  }

  /** A second job for a vehicle of another make, short of the same article. */
  async function addSecondMakeLine(reservationFixture: ReservationFixture) {
    const { prisma, tenant, siteId, catalogItemId } = reservationFixture;
    const name = `second-make-${Date.now()}`;
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name,
        normalized_name: name,
        isVehicleMake: true,
      },
    });
    await prisma.vehicle.updateMany({
      where: { workshop_orders: { some: { id: reservationFixture.orderId } } },
      data: { plate: 'W-FIRST' },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Audi',
        model: 'A4',
        year: 2021,
        plate: 'W-SECOND',
        make_brand_id: brand.id,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        order_number: `SECOND-${Date.now()}`,
        site_id: siteId,
        vehicle_id: vehicle.id,
        status: 'IN_PROGRESS',
        odometer: 1000,
        fuel_level: 50,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Service',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: 'SECOND-SKU',
        description: 'Brake pad',
        quantity: 1,
        unit_price: 20,
        catalog_item_id: catalogItemId,
      },
    });
    return { lineId: line.id, brandId: brand.id };
  }

  function getReservationIdForLine(
    lines: Array<{
      workshopTaskLineItemId: string;
      reservationId: string;
    }>,
    lineId: string,
  ): string {
    const line = lines.find(
      (candidate) => candidate.workshopTaskLineItemId === lineId,
    );
    if (!line) {
      throw new Error(`Requisition response did not include line ${lineId}.`);
    }
    return line.reservationId;
  }

  async function expectPickAvailability(
    reservationFixture: ReservationFixture,
    expected: Record<string, unknown>,
  ) {
    const availability = await request(app.getHttpServer())
      .get(
        `/api/workshop/orders/${reservationFixture.orderId}/pick-availability`,
      )
      .set('Authorization', `Bearer ${reservationFixture.authToken}`)
      .expect(200);
    expect(availability.body.lines).toEqual([
      expect.objectContaining(expected),
    ]);
  }

  async function createAllocatedPurchaseOrder(
    reservationFixture: ReservationFixture,
  ) {
    const sheet = await postRequisitionSheet(reservationFixture, [
      { lineId: reservationFixture.lineId, quantity: 1 },
    ]);
    const reservationId = sheet.body.lines[0].reservationId;
    const purchaseOrder = await postCreatePurchaseOrder(
      reservationFixture,
      sheet.body.id,
      [{ reservationId, unitCost: 10 }],
    );
    return { sheet, reservationId, purchaseOrder };
  }

  function markPurchaseOrderSent(
    reservationFixture: ReservationFixture,
    purchaseOrderId: string,
  ) {
    return request(app.getHttpServer())
      .post(`/api/purchase-orders/${purchaseOrderId}/mark-as-sent`)
      .set('Authorization', `Bearer ${reservationFixture.authToken}`)
      .expect(200);
  }

  async function stageAllocatedReservation(
    reservationFixture: ReservationFixture,
  ): Promise<string> {
    const { reservationId, purchaseOrder } =
      await createAllocatedPurchaseOrder(reservationFixture);
    await markPurchaseOrderSent(reservationFixture, purchaseOrder.body.id);
    await request(app.getHttpServer())
      .post(`/api/purchase-orders/${purchaseOrder.body.id}/receive`)
      .set('Authorization', `Bearer ${reservationFixture.authToken}`)
      .send({
        items: [{ itemId: purchaseOrder.body.items[0].id, quantity: 1 }],
      })
      .expect(201);
    return reservationId;
  }

  async function postCreatePurchaseOrder(
    reservationFixture: ReservationFixture,
    requisitionId: string,
    items: { reservationId: string; unitCost: number }[],
  ) {
    return request(app.getHttpServer())
      .post(`/api/parts-requisitions/${requisitionId}/create-purchase-order`)
      .set('Authorization', `Bearer ${reservationFixture.authToken}`)
      .send({
        vendorId: reservationFixture.vendorId,
        items,
      });
  }

  async function createReservationFixture(
    prefix: string,
    sourceType: 'bin' | 'warehouse' = 'bin',
    staged = true,
    siteOwned = true,
  ): Promise<ReservationFixture> {
    const tenant = await createTestTenant(basePrisma, prefix);
    const prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const site = await prisma.site.findFirstOrThrow({
      where: { code: 'MAIN' },
    });
    const sourceLocation = await prisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        code: `${prefix}-SOURCE-${Date.now()}`,
        name: `${sourceType} source`,
        type: sourceType,
      },
    });
    const stagingLocation = await prisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        code: `${prefix}-STAGING-${Date.now()}`,
        name: 'Staging tote',
        type: 'staging_tote',
      },
    });
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `${prefix}-SKU-${Date.now()}`,
        name: 'Brake pad',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const makeName = `${prefix}-make-${Date.now()}`;
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name: makeName,
        normalized_name: makeName.toLowerCase(),
        isVehicleMake: true,
      },
    });
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: `${prefix} vendor`,
        email: `${prefix}-vendor@example.com`,
        account_number: `${prefix}-ACC-${Date.now()}`,
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        make_brand_id: brand.id,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        order_number: `${prefix}-ORDER-${Date.now()}`,
        site_id: siteOwned ? site.id : null,
        vehicle_id: vehicle.id,
        staging_location_id: staged ? stagingLocation.id : null,
        status: 'IN_PROGRESS',
        odometer: 50000,
        fuel_level: 75,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Replace brake pads',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: catalogItem.sku,
        description: catalogItem.name,
        quantity: 1,
        unit_price: 20,
        catalog_item_id: catalogItem.id,
      },
    });
    const stock = await prisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItem.id,
        site_id: site.id,
        location_id: sourceLocation.id,
        quantity_on_hand: 1,
      },
    });

    return {
      tenant,
      prisma,
      siteId: site.id,
      authToken: createTestAuthToken(authService, tenant),
      orderId: order.id,
      lineId: line.id,
      stockId: stock.id,
      sourceLocationId: sourceLocation.id,
      stagingLocationId: stagingLocation.id,
      catalogItemId: catalogItem.id,
      brandId: brand.id,
      vendorId: vendor.id,
    };
  }

  async function createOtherSiteBin(
    reservationFixture: ReservationFixture,
  ): Promise<string> {
    const legalEntity =
      await reservationFixture.prisma.legalEntity.findFirstOrThrow();
    const otherSite = await reservationFixture.prisma.site.create({
      data: {
        tenant_id: reservationFixture.tenant.tenantId,
        legal_entity_id: legalEntity.id,
        code: `OTHER-${Date.now()}`,
        name: 'Other site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
      },
    });
    const location = await reservationFixture.prisma.storageLocation.create({
      data: {
        tenant_id: reservationFixture.tenant.tenantId,
        site_id: otherSite.id,
        code: `OTHER-BIN-${Date.now()}`,
        name: 'Other site bin',
        type: 'bin',
      },
    });
    return location.id;
  }

  async function createTechIdentity(
    reservationFixture: ReservationFixture,
    role: 'TECH' | 'ACCOUNTING' = 'TECH',
  ) {
    const firebaseUid = `e2e-parts-${role.toLowerCase()}-${Date.now()}`;
    const user = await basePrisma.user.create({
      data: {
        firebaseUid,
        email: `${firebaseUid}@example.com`,
      },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: reservationFixture.tenant.tenantId,
      userId: user.id,
      role,
    });
    await runWithTenantContext(reservationFixture.tenant.tenantId, async () => {
      await basePrisma.siteMembership.create({
        data: {
          tenant_id: reservationFixture.tenant.tenantId,
          user_id: user.id,
          site_id: reservationFixture.siteId,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: reservationFixture.siteId },
      });
    });

    return {
      authToken: authService.createTestToken({
        sub: firebaseUid,
        email: user.email,
        tenantId: reservationFixture.tenant.tenantId,
        role,
      }),
    };
  }

  async function expectReservationState(
    reservationFixture: ReservationFixture,
    expected: {
      quantityReserved: string;
      reservationCount: number;
      lineItemsVersion: number;
    },
  ): Promise<void> {
    const stock =
      await reservationFixture.prisma.inventoryStock.findFirstOrThrow({
        where: { id: reservationFixture.stockId },
      });
    expect(stock.quantity_reserved).toEqual(
      new Prisma.Decimal(expected.quantityReserved),
    );

    const reservationCount =
      await reservationFixture.prisma.partsReservation.count({
        where: { workshop_task_line_item_id: reservationFixture.lineId },
      });
    expect(reservationCount).toBe(expected.reservationCount);

    const task = await reservationFixture.prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: reservationFixture.orderId },
    });
    expect(task.line_items_version).toBe(expected.lineItemsVersion);
  }

  async function postReservation(
    authToken: string,
    lineId: string,
    locationId: string,
  ) {
    return request(app.getHttpServer())
      .post('/api/parts-reservations')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      });
  }
});
