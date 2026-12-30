import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { siteDay } from '../src/common/i18n/vienna-date-time.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupPartsVendorTenant } from './helpers/parts-vendor-setup.js';
import {
  activateTestSite,
  createRoleBearer,
  teardownTestSuite,
} from './helpers/role-session.js';
import { seedReservedLine } from './helpers/scanner-accepting-fixtures.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

jest.setTimeout(60000);

interface ReturnLine {
  id: string;
  reason: string;
  quantity: number;
  heldQuantity: number;
  shippedQuantity: number;
  description: string;
}
interface Return {
  id: string;
  returnNumber: string;
  status: string;
  source: string;
  expectedAmount: number | null;
  creditedAmount: number;
  approvalNumber: string | null;
  returnDeadline: string | null;
  deadlineState: string;
  lines: ReturnLine[];
}

/** The calendar day this many days before today, as the site counts it. */
function daysAgo(days: number): string {
  const today = new Date(siteDay(new Date()));
  today.setUTCDate(today.getUTCDate() - days);
  return today.toISOString().slice(0, 10);
}

describe('Returns to the supplier (AUT-3298, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let vendorId: string;
  let sequence = 0;

  const db = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    bearer: string = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  beforeAll(async () => {
    ({ app, prisma, tenant, token, siteId, vendorId } =
      await setupPartsVendorTenant({
        slug: 'aut3298',
        warehouseCode: 'WH-3298',
        binCode: 'WH-3298-GEN',
        vendorName: 'Parts vendor',
        accountNumber: 'AUT3298',
      }));
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  const part = () => {
    sequence += 1;
    return db().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `RET-${sequence}`,
        name: 'Brake disc',
        cost_price: 10,
        retail_price: 20,
      },
    });
  };

  /** A sent order with one line of `quantity` units at 95.00 net. */
  const order = async (quantity: number) => {
    const item = await part();
    const created = await call('post', '/purchase-orders')
      .send({
        vendorId,
        items: [{ catalogItemId: item.id, quantity, unitCost: 95 }],
      })
      .expect(201);
    const poId = created.body.id as string;
    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    return {
      poId,
      itemId: created.body.items[0].id as string,
      catalogItemId: item.id,
      sku: item.sku,
    };
  };

  /** Units on hand per location type. */
  const stockByType = async (catalogItemId: string) => {
    const rows = await db().inventoryStock.findMany({
      where: { catalog_item_id: catalogItemId },
      include: { location: { select: { type: true } } },
    });
    const totals: Record<string, number> = {};
    for (const row of rows) {
      totals[row.location.type] =
        (totals[row.location.type] ?? 0) + Number(row.quantity_on_hand);
    }
    return totals;
  };

  const returnPage = async (query = '') =>
    (await call('get', `/supplier-returns${query}`).expect(200)).body as {
      data: Return[];
      meta: { page: number; hasMore: boolean };
    };
  const returns = async (query = '') => (await returnPage(query)).data;
  const orderStatus = async (poId: string) =>
    (await db().purchaseOrder.findFirstOrThrow({ where: { id: poId } })).status;
  const resolve = (id: string, body: object) =>
    call('post', `/supplier-returns/${id}/resolve`).send({
      reason: 'Refused',
      ...body,
    });
  /** `quantity` units of a part received and then returned from stock. */
  const stockReturn = async (quantity: number) => {
    const po = await order(quantity);
    await call('post', `/purchase-orders/${po.poId}/receive`)
      .send({ items: [{ itemId: po.itemId, quantity }] })
      .expect(201);
    const created = (
      await call('post', '/supplier-returns')
        .send({
          vendorId,
          source: 'STOCK',
          lines: [{ catalogItemId: po.catalogItemId, quantity }],
        })
        .expect(200)
    ).body as Return;
    return { po, created, lineId: created.lines[0].id };
  };
  const returnFor = async (poId: string) => {
    const rows = await db().supplierReturn.findMany({
      where: { purchase_order_id: poId },
    });
    expect(rows).toHaveLength(1);
    return (await call('get', `/supplier-returns/${rows[0].id}`).expect(200))
      .body as Return;
  };
  /** 3 of the 4 ordered units arrive fine, 1 arrives damaged. */
  const receiveWithDamage = (
    po: { poId: string; itemId: string },
    keepOpen: boolean,
  ) =>
    call('post', `/purchase-orders/${po.poId}/receive`)
      .send({
        items: [{ itemId: po.itemId, quantity: 3 }],
        complaints: [
          { itemId: po.itemId, quantity: 1, reason: 'DAMAGED', keepOpen },
        ],
      })
      .expect(201);
  const receiveDamaged = async (keepOpen: boolean) => {
    const po = await order(4);
    await receiveWithDamage(po, keepOpen);
    return po;
  };
  const poItem = (itemId: string) =>
    db().purchaseOrderItem.findFirstOrThrow({ where: { id: itemId } });
  /** 4 ordered for a job: 3 go into its tote, 1 arrives damaged. */
  const receiveDamagedForJob = async (keepOpen: boolean) => {
    const po = await order(4);
    const { reservation } = await seedReservedLine(
      { tp: db, tenant, siteId },
      {
        partId: po.catalogItemId,
        sku: po.sku,
        orderItemId: po.itemId,
        quantity: 4,
      },
    );
    await receiveWithDamage(po, keepOpen);
    return { po, lineId: reservation.workshop_task_line_item_id };
  };
  const jobSlices = async (workshopTaskLineId: string) => {
    const rows = await db().partsReservation.findMany({
      where: { workshop_task_line_item_id: workshopTaskLineId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      kind: row.kind,
      status: row.status,
      quantity: Number(row.quantity),
    }));
  };
  const reservedInBins = async (catalogItemId: string) => {
    const rows = await db().inventoryStock.findMany({
      where: { catalog_item_id: catalogItemId, location: { type: 'bin' } },
    });
    return rows.reduce((sum, row) => sum + Number(row.quantity_reserved), 0);
  };
  const creditNote = async (total: number) => {
    sequence += 1;
    return db().vendorCreditNote.create({
      data: {
        tenant_id: tenant.tenantId,
        vendor_id: vendorId,
        credit_number: `GS-${sequence}`,
        credit_number_normalized: `gs-${sequence}`,
        credit_date: new Date(),
        total_amount: total,
        remaining_amount: total,
        tax_rate: 20,
        document_storage_bucket: 'b',
        document_storage_key: `k-${sequence}`,
        document_sha256: 'x',
        document_filename: 'gs.pdf',
        document_content_type: 'application/pdf',
        document_size_bytes: 1,
      },
    });
  };
  const send = (id: string) =>
    call('post', `/supplier-returns/${id}/send`).send({ via: 'MANUAL' });

  it('WHEN 4 arrive and 1 is damaged THEN 3 are available, 1 is blocked and the order line is done', async () => {
    const po = await receiveDamaged(false);

    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 3, blocked: 1 });
    expect(Number((await poItem(po.itemId)).quantity_received)).toBe(4);
    const created = await returnFor(po.poId);
    expect(created).toMatchObject({
      status: 'OPEN',
      source: 'GOODS_RECEIPT',
      expectedAmount: 95,
      lines: [{ reason: 'DAMAGED', quantity: 1, heldQuantity: 1 }],
    });
    expect(created.returnNumber).toMatch(/^RS-\d{4}-\d{4}$/);
    expect((await returns('?openOnly=true')).map((row) => row.id)).toContain(
      created.id,
    );
  });

  it('WHEN the damaged unit is kept open THEN it stays on the order for a redelivery', async () => {
    const po = await receiveDamaged(true);

    expect(Number((await poItem(po.itemId)).quantity_received)).toBe(3);
    const row = await db().purchaseOrder.findFirstOrThrow({
      where: { id: po.poId },
    });
    expect(row.status).toBe('PARTIAL');
  });

  it('WHEN complained units count as received THEN the supplier bill offers them with the day of their receipt (AUT-4880)', async () => {
    const unbilled = async (itemId: string) => {
      const response = await call(
        'get',
        `/vendors/${vendorId}/unbilled-receipts`,
      ).expect(200);
      return (response.body as Array<{ purchaseOrderItemId: string }>).find(
        (row) => row.purchaseOrderItemId === itemId,
      );
    };
    const po = await order(10);
    const delivery = {
      receivedOn: daysAgo(3),
      deliveryNoteNumber: 'LS-4880-C',
    };
    await call('post', `/purchase-orders/${po.poId}/receive`)
      .send({
        ...delivery,
        items: [{ itemId: po.itemId, quantity: 7 }],
        complaints: [{ itemId: po.itemId, quantity: 2, reason: 'DAMAGED' }],
      })
      .expect(201);
    expect(await unbilled(po.itemId)).toMatchObject({
      quantityReceived: 9,
      quantityPending: 9,
      deliveryNoteNumbers: ['LS-4880-C'],
      deliveries: [{ ...delivery, quantity: 9 }],
    });

    // Kept open: counted only once the complaint is withdrawn.
    const open = await receiveDamaged(true);
    expect(await unbilled(open.itemId)).toMatchObject({
      quantityReceived: 3,
      deliveries: [{ quantity: 3 }],
    });
    const complaint = await returnFor(open.poId);
    await call('post', `/supplier-returns/${complaint.id}/cancel`).expect(200);
    expect(await unbilled(open.itemId)).toMatchObject({
      quantityReceived: 4,
      deliveries: [{ quantity: 4 }],
    });
  });

  it('WHEN a wrong part arrives THEN it is listed with number or free text and nothing is stocked', async () => {
    const po = await order(1);

    await call('post', `/purchase-orders/${po.poId}/receive`)
      .send({
        items: [],
        wrongParts: [
          { partNumber: po.sku, description: '', quantity: 1 },
          { description: 'Unknown bracket', quantity: 2 },
        ],
      })
      .expect(201);

    const created = await returnFor(po.poId);
    expect(created.lines.map((line) => line.description)).toEqual([
      'Brake disc',
      'Unknown bracket',
    ]);
    expect(await stockByType(po.catalogItemId)).toEqual({});
  });

  it('WHEN a complaint exceeds the open quantity THEN it is refused and nothing is booked', async () => {
    const po = await order(1);

    const response = await call('post', `/purchase-orders/${po.poId}/receive`)
      .send({
        items: [],
        complaints: [{ itemId: po.itemId, quantity: 2, reason: 'DAMAGED' }],
      })
      .expect(422);

    expect(response.body.code).toBe('SUPPLIER_RETURN_QUANTITY_INVALID');
    expect(await stockByType(po.catalogItemId)).toEqual({});
  });

  it('WHEN the return is sent THEN the held stock goes down and a receipt with a complaint cannot be reversed', async () => {
    const po = await receiveDamaged(false);
    const created = await returnFor(po.poId);

    const sent = (await send(created.id).expect(200)).body as Return;

    expect(sent.status).toBe('SENT');
    expect(sent.lines[0].shippedQuantity).toBe(1);
    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 3, blocked: 0 });
    const receipts = await db().purchaseReceipt.findMany({
      where: { purchase_order_id: po.poId },
    });
    const reversal = await call(
      'post',
      `/purchase-orders/${po.poId}/receipts/${receipts[0].id}/reverse`,
    )
      .send({ reason: 'Mistake' })
      .expect(409);
    expect(reversal.body.code).toBe('PURCHASE_RECEIPT_HAS_RETURN');
    await send(created.id).expect(409);
  });

  it('WHEN the supplier credits less than expected THEN the difference needs a reason and the return closes', async () => {
    const po = await receiveDamaged(false);
    const created = await returnFor(po.poId);
    await send(created.id).expect(200);
    const note = await creditNote(500);
    const link = (differenceReason?: string) =>
      call('post', `/supplier-returns/${created.id}/credits`).send({
        creditNoteId: note.id,
        lines: [
          { lineId: created.lines[0].id, amount: 85.5, differenceReason },
        ],
      });

    const refused = await link().expect(422);
    expect(refused.body.code).toBe('SUPPLIER_RETURN_REASON_REQUIRED');
    const closed = (await link('10 % restocking fee').expect(200))
      .body as Return;

    expect(closed).toMatchObject({
      status: 'CLOSED',
      expectedAmount: 95,
      creditedAmount: 85.5,
    });
    expect(
      (await returns('?openOnly=true')).map((row) => row.id),
    ).not.toContain(created.id);
  });

  it('WHEN the supplier refuses the shipment THEN one call takes it back into stock with the reason', async () => {
    const po = await receiveDamaged(false);
    const created = await returnFor(po.poId);
    await send(created.id).expect(200);

    const done = (
      await call('post', `/supplier-returns/${created.id}/resolve`)
        .send({
          lineId: created.lines[0].id,
          quantity: 1,
          pool: 'SHIPPED',
          disposition: 'RESTOCK',
          reason: 'Not damaged',
        })
        .expect(200)
    ).body as Return;

    expect(done.status).toBe('CLOSED');
    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 4, blocked: 0 });
  });

  it('WHEN a return starts from stock with 3 of 5 approved THEN 3 leave and the rest can be scrapped', async () => {
    const po = await order(5);
    await call('post', `/purchase-orders/${po.poId}/receive`)
      .send({ items: [{ itemId: po.itemId, quantity: 5 }] })
      .expect(201);

    const created = (
      await call('post', '/supplier-returns')
        .send({
          vendorId,
          source: 'STOCK',
          lines: [{ catalogItemId: po.catalogItemId, quantity: 5 }],
        })
        .expect(200)
    ).body as Return;
    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 0, blocked: 5 });
    const lineId = created.lines[0].id;
    const approved = (
      await call('post', `/supplier-returns/${created.id}/approval`)
        .send({
          approvalNumber: 'RMA-77',
          lines: [{ lineId, approvedQuantity: 3 }],
        })
        .expect(200)
    ).body as Return;
    expect(approved.approvalNumber).toBe('RMA-77');
    expect(approved.expectedAmount).toBe(285);
    const sent = (await send(created.id).expect(200)).body as Return;
    expect(sent.lines[0]).toMatchObject({
      shippedQuantity: 3,
      heldQuantity: 2,
    });
    await call('post', `/supplier-returns/${created.id}/resolve`)
      .send({
        lineId,
        quantity: 2,
        pool: 'HELD',
        disposition: 'SCRAP',
        reason: 'Not accepted',
      })
      .expect(200);

    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 0, blocked: 0 });
  });

  it('WHEN more is returned from stock than is free THEN it is refused', async () => {
    const item = await part();

    const response = await call('post', '/supplier-returns')
      .send({
        vendorId,
        source: 'STOCK',
        lines: [{ catalogItemId: item.id, quantity: 1 }],
      })
      .expect(422);

    expect(response.body.code).toBe('SUPPLIER_RETURN_STOCK_SHORT');
  });

  it('WHEN a fitted part fails THEN a return starts without stock and the brand rule sets deadline and deduction', async () => {
    await call('put', '/supplier-returns/rules')
      .send({ vendorId, returnDays: 3, deductionPercent: 10 })
      .expect(200);
    const po = await order(1);
    await call('post', `/purchase-orders/${po.poId}/receive`)
      .send({ items: [{ itemId: po.itemId, quantity: 1 }] })
      .expect(201);

    const created = (
      await call('post', '/supplier-returns')
        .send({
          vendorId,
          source: 'AFTER_INSTALLATION',
          lines: [
            { catalogItemId: po.catalogItemId, quantity: 1, reason: 'DEFECT' },
          ],
        })
        .expect(200)
    ).body as Return;

    expect(created).toMatchObject({
      source: 'AFTER_INSTALLATION',
      expectedAmount: 85.5,
      deadlineState: 'SOON',
    });
    expect(created.returnDeadline).not.toBeNull();
    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 1 });
  });

  it('WHEN a complaint is withdrawn THEN the goods are available again', async () => {
    const po = await receiveDamaged(true);
    const created = await returnFor(po.poId);

    await call('post', `/supplier-returns/${created.id}/cancel`).expect(200);

    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 4, blocked: 0 });
    expect(Number((await poItem(po.itemId)).quantity_received)).toBe(4);
    expect(await orderStatus(po.poId)).toBe('COMPLETED');
  });

  it('WHEN a unit kept open is refused and restocked THEN the order line counts it and the order is done', async () => {
    const po = await receiveDamaged(true);
    const created = await returnFor(po.poId);
    await send(created.id).expect(200);
    expect(await orderStatus(po.poId)).toBe('PARTIAL');

    await resolve(created.id, {
      lineId: created.lines[0].id,
      quantity: 1,
      pool: 'SHIPPED',
      disposition: 'RESTOCK',
    }).expect(200);

    expect(Number((await poItem(po.itemId)).quantity_received)).toBe(4);
    expect(await orderStatus(po.poId)).toBe('COMPLETED');
    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 4, blocked: 0 });
  });

  it('WHEN a damaged unit of a job line is not redelivered THEN the job no longer waits for it', async () => {
    const { po, lineId } = await receiveDamagedForJob(false);

    expect(await jobSlices(lineId)).toEqual([
      { kind: 'REQUISITION', status: 'STAGED', quantity: 3 },
    ]);
    expect(await orderStatus(po.poId)).toBe('COMPLETED');
  });

  it.each(['cancelled', 'restocked'])(
    'WHEN a unit kept open for a job is %s THEN it is held for the job',
    async (how) => {
      const { po, lineId } = await receiveDamagedForJob(true);
      const created = await returnFor(po.poId);

      if (how === 'cancelled') {
        await call('post', `/supplier-returns/${created.id}/cancel`).expect(
          200,
        );
      } else {
        await resolve(created.id, {
          lineId: created.lines[0].id,
          quantity: 1,
          pool: 'HELD',
          disposition: 'RESTOCK',
        }).expect(200);
      }

      expect(await jobSlices(lineId)).toEqual([
        { kind: 'REQUISITION', status: 'STAGED', quantity: 3 },
        { kind: 'ON_HAND', status: 'OPEN', quantity: 1 },
      ]);
      expect(await reservedInBins(po.catalogItemId)).toBe(1);
      expect(await orderStatus(po.poId)).toBe('COMPLETED');
    },
  );

  it('WHEN 3 of 5 are sent and settled without credit note THEN the 2 held units can still be scrapped', async () => {
    const { po, created, lineId } = await stockReturn(5);
    await call('post', `/supplier-returns/${created.id}/approval`)
      .send({ lines: [{ lineId, approvedQuantity: 3 }] })
      .expect(200);
    await send(created.id).expect(200);

    const closed = (
      await call(
        'post',
        `/supplier-returns/${created.id}/lines/${lineId}/close`,
      )
        .send({ reason: 'Replacement delivered' })
        .expect(200)
    ).body as Return;

    expect(closed.status).toBe('SENT');
    expect(closed.lines[0]).toMatchObject({
      heldQuantity: 2,
      openShippedQuantity: 0,
      settled: false,
    });
    const done = (
      await resolve(created.id, {
        lineId,
        quantity: 2,
        pool: 'HELD',
        disposition: 'SCRAP',
      }).expect(200)
    ).body as Return;
    expect(done.status).toBe('CLOSED');
    expect(await stockByType(po.catalogItemId)).toEqual({ bin: 0, blocked: 0 });
  });

  it('WHEN a fitted part is refused and taken back THEN it goes into stock', async () => {
    const item = await part();
    const created = (
      await call('post', '/supplier-returns')
        .send({
          vendorId,
          source: 'AFTER_INSTALLATION',
          lines: [{ catalogItemId: item.id, quantity: 1, reason: 'DEFECT' }],
        })
        .expect(200)
    ).body as Return;
    await send(created.id).expect(200);
    expect(await stockByType(item.id)).toEqual({});

    await resolve(created.id, {
      lineId: created.lines[0].id,
      quantity: 1,
      pool: 'SHIPPED',
      disposition: 'RESTOCK',
    }).expect(200);

    expect(await stockByType(item.id)).toEqual({ bin: 1 });
  });

  it('WHEN a part without catalog entry is to be restocked THEN it is refused', async () => {
    const created = (
      await call('post', '/supplier-returns')
        .send({
          vendorId,
          source: 'AFTER_INSTALLATION',
          lines: [{ description: 'Unknown bracket', quantity: 1 }],
        })
        .expect(200)
    ).body as Return;
    expect(created.returnDeadline).toBeNull();

    const response = await resolve(created.id, {
      lineId: created.lines[0].id,
      quantity: 1,
      pool: 'HELD',
      disposition: 'RESTOCK',
    }).expect(422);

    expect(response.body.code).toBe('SUPPLIER_RETURN_NOT_STOCKABLE');
  });

  it('WHEN the part arrived before the return window THEN the deadline is overdue', async () => {
    await call('put', '/supplier-returns/rules')
      .send({ vendorId, returnDays: 30, deductionPercent: 10 })
      .expect(200);
    const po = await order(1);
    await call('post', `/purchase-orders/${po.poId}/receive`)
      .send({
        items: [{ itemId: po.itemId, quantity: 1 }],
        receivedOn: daysAgo(40),
      })
      .expect(201);

    const created = (
      await call('post', '/supplier-returns')
        .send({
          vendorId,
          source: 'STOCK',
          lines: [{ catalogItemId: po.catalogItemId, quantity: 1 }],
        })
        .expect(200)
    ).body as Return;

    expect(created).toMatchObject({
      returnDeadline: daysAgo(10),
      deadlineState: 'OVERDUE',
    });
  });

  it('WHEN one credit note covers two returns THEN each line is linked, up to the amount of the note', async () => {
    const first = await stockReturn(1);
    const second = await stockReturn(1);
    const third = await stockReturn(1);
    const note = await creditNote(180);
    const link = (target: { created: Return; lineId: string }) =>
      call('post', `/supplier-returns/${target.created.id}/credits`).send({
        creditNoteId: note.id,
        lines: [
          {
            lineId: target.lineId,
            amount: 85.5,
            differenceReason: 'Usual deduction',
          },
        ],
      });
    for (const target of [first, second, third]) {
      await send(target.created.id).expect(200);
    }

    await link(first).expect(200);
    await link(second).expect(200);
    const refused = await link(third).expect(422);

    expect(refused.body.code).toBe('SUPPLIER_RETURN_CREDIT_INVALID');
    const linked = await db().supplierReturnCredit.findMany({
      where: { vendor_credit_note_id: note.id },
    });
    expect(linked.map((row) => row.return_line_id).sort()).toEqual(
      [first.lineId, second.lineId].sort(),
    );
  });

  it('WHEN the brand is ordered by file THEN the return goes that way, else as the supplier default', async () => {
    const brand = await db().brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Filebrand',
        normalized_name: 'filebrand',
      },
    });
    const vendor = await db().vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'File vendor',
        email: 'file@vendor.test',
        own_customer_number: '0042',
        supportedBrands: { connect: [{ id: brand.id }] },
      },
    });
    const format = await call('post', '/order-setup/formats')
      .send({
        name: 'Return CSV',
        spec: {
          fileType: 'CSV',
          delimiter: ';',
          charset: 'windows-1252',
          lineEnd: 'CRLF',
          header: false,
          wholeQuantities: true,
          columns: [
            { field: 'customerNumber' },
            { field: 'partNumber' },
            { field: 'quantity' },
          ],
        },
      })
      .expect(200);
    const setting = (body: object) =>
      call('put', `/order-setup/vendors/${vendor.id}/settings`)
        .send({ orderTypes: [], ...body })
        .expect(200);
    await setting({ method: 'EMAIL' });
    await setting({
      method: 'FILE',
      brandId: brand.id,
      formatId: format.body.id,
    });
    const returnOf = async (brandId: number | null) => {
      const item = await part();
      await db().catalogItem.updateMany({
        where: { id: item.id, tenant_id: tenant.tenantId },
        data: { brand_id: brandId },
      });
      const created = await call('post', '/supplier-returns')
        .send({
          vendorId: vendor.id,
          source: 'AFTER_INSTALLATION',
          lines: [{ catalogItemId: item.id, quantity: 2 }],
        })
        .expect(200);
      return { id: created.body.id as string, sku: item.sku };
    };

    const branded = await returnOf(brand.id);
    const other = await returnOf(null);

    const channel = async (id: string) =>
      (await call('get', `/supplier-returns/${id}/channel`).expect(200)).body
        .method as string;
    expect(await channel(branded.id)).toBe('FILE');
    expect(await channel(other.id)).toBe('EMAIL');
    const file = await call('get', `/supplier-returns/${branded.id}/file`)
      .expect(200)
      .expect('Content-Type', /text\/plain/);
    expect(file.text).toBe(`0042;${branded.sku};2\r\n`);
  });

  it('WHEN there are more returns than one page THEN open ones lead and the rest follows', async () => {
    await db().supplierReturn.createMany({
      data: Array.from({ length: 30 }, (_, index) => ({
        tenant_id: tenant.tenantId,
        site_id: siteId,
        vendor_id: vendorId,
        return_number: `PAGE-${index}`,
        source: 'STOCK' as const,
        status: 'CLOSED' as const,
        return_deadline: new Date(daysAgo(30)),
      })),
    });
    const open = (await stockReturn(1)).created;

    const first = await returnPage();
    const second = await returnPage('?page=2');

    expect(first.meta).toEqual({ page: 1, hasMore: true });
    expect(first.data).toHaveLength(25);
    expect(first.data[0].status).toBe('OPEN');
    expect(first.data.map((row) => row.id)).toContain(open.id);
    expect(second.data.length).toBeGreaterThan(0);
    const ids = [...first.data, ...second.data].map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('WHEN a cancelled counter order already arrived and is sent back THEN the goods are held on a return', async () => {
    const item = await part();
    const customer = await db().customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: 'Musterfrau',
      },
    });
    const sales = await call('post', '/sales-orders')
      .send({
        customer_id: customer.id,
        items: [
          {
            catalog_item_id: item.id,
            description: 'Brake disc',
            quantity: 2,
            unit_price: 20,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await call('patch', `/sales-orders/${sales.body.id}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    const ordered = await call('post', '/counter-parts/supplier-orders')
      .send({ vendorId, lines: [{ salesOrderItemId: sales.body.items[0].id }] })
      .expect(201);
    const poId = ordered.body.purchaseOrderId as string;
    await call('post', `/purchase-orders/${poId}/mark-as-sent`).expect(200);
    const po = (await call('get', `/purchase-orders/${poId}`).expect(200)).body;
    const lineId = po.items[0].id as string;
    await call('post', `/purchase-orders/${poId}/receive`)
      .send({ items: [{ itemId: lineId, quantity: 2 }] })
      .expect(201);
    await call('post', `/sales-orders/${sales.body.id}/cancel`)
      .send({ reason: 'Kunde storniert' })
      .expect(200);

    await call('post', `/counter-parts/cancellations/${lineId}`)
      .send({ decision: 'RETURN_TO_VENDOR' })
      .expect(204);

    expect(await stockByType(item.id)).toMatchObject({ blocked: 2 });
    expect(await returnFor(poId)).toMatchObject({
      status: 'OPEN',
      source: 'COUNTER_CANCELLATION',
      lines: [{ reason: 'NOT_NEEDED', quantity: 2, heldQuantity: 2 }],
    });
  });

  it('WHEN another tenant or a technician asks THEN the return is not reachable', async () => {
    const po = await receiveDamaged(false);
    const created = await returnFor(po.poId);
    const other = await createTestTenant(prisma, 'aut3298b');
    const otherToken = createTestAuthToken(app.get(AuthService), other);
    await activateTestSite(
      prisma,
      other,
      await resolveTestMainSiteId(prisma, other.tenantId),
    );
    const tech = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.TECH,
    );

    await call('get', `/supplier-returns/${created.id}`, otherToken).expect(
      404,
    );
    await call('get', '/supplier-returns', tech).expect(403);
    await call('post', `/supplier-returns/${created.id}/send`, tech)
      .send({ via: 'MANUAL' })
      .expect(403);
  });
});
