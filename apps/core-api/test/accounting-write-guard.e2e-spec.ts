import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { createMemberBearer } from './tenant-test-utils.js';

jest.setTimeout(120000);

type Method = 'get' | 'post' | 'patch';
type Role = 'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING';
const MISSING = '00000000-0000-4000-8000-000000000000';

/** AUT-2420: ACCOUNTING may only write where the operation table allows it, also on unguarded controllers. */
describe('ACCOUNTING write restriction (AUT-2420 e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  const bearers = {} as Record<Role, string>;
  let counter = 0;

  const call = (method: Method, url: string, auth: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return body ? req.send(body) : req;
  };

  /** A draft vehicle sale the OWNER can finalize. */
  async function seedDraftSale() {
    counter += 1;
    const { received } = await suite.createAndReceive({
      vin: vin(`WG${counter}`),
      sellerType: 'VENDOR',
    });
    const sale = await call('post', '/api/vehicle-sales', bearers.OWNER, {
      vehicle_id: received.vehicle_id,
      customer_id: suite.buyerId,
      sale_price: 12000,
    }).expect(201);
    return sale.body.id as string;
  }

  const sequenceTotal = async () => {
    const rows = await suite.prisma.invoiceSequence.findMany({
      where: { tenant_id: suite.tenantId },
    });
    return rows.reduce((sum, row) => sum + row.current, 0);
  };

  let finalizedInvoiceId: string;
  let readableSaleId: string;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    app = suite.app;
    const { basePrisma, prisma, tenantId } = suite;
    bearers.OWNER = `Bearer ${suite.authToken}`;
    const owner = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${tenantId}` },
    });
    const tenant = {
      tenantId,
      firebaseUid: owner.firebaseUid ?? '',
      email: owner.email,
      role: TenantMemberRole.OWNER,
    };
    for (const role of ['ADMIN', 'SALES', 'ACCOUNTING'] as const) {
      bearers[role] = await createMemberBearer(
        basePrisma,
        app.get(AuthService),
        tenant,
        role,
      );
      // Members work on the owner's site, so only the restriction under test can say 403.
      const member = await basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
      });
      await basePrisma.user.update({
        where: { id: member.id },
        data: { active_site_id: owner.active_site_id },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: member.id,
          site_id: owner.active_site_id as string,
          is_active: true,
        },
      });
    }
    readableSaleId = await seedDraftSale();
    const finalized = await call(
      'post',
      `/api/vehicle-sales/${readableSaleId}/finalize`,
      bearers.OWNER,
    ).expect(201);
    finalizedInvoiceId = finalized.body.invoice.id as string;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  describe('ACCOUNTING', () => {
    it('refuses vehicle sale finalize with 403 and consumes no invoice number', async () => {
      const saleId = await seedDraftSale();
      const before = await sequenceTotal();
      const invoicesBefore = await suite.prisma.invoice.count({
        where: { tenant_id: suite.tenantId },
      });

      await call(
        'post',
        `/api/vehicle-sales/${saleId}/finalize`,
        bearers.ACCOUNTING,
      ).expect(403);

      const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
        where: { id: saleId },
      });
      expect(sale.status).toBe('DRAFT');
      expect(await sequenceTotal()).toBe(before);
      expect(
        await suite.prisma.invoice.count({
          where: { tenant_id: suite.tenantId },
        }),
      ).toBe(invoicesBefore);
    });

    /** One money write per area: vehicle sale, invoice, settlement, workshop. Purchase invoices are open (AUT-1521, AUT-3257). */
    const moneyWrites: Array<[string, Method, () => string]> = [
      ['vehicle sale create', 'post', () => '/api/vehicle-sales'],
      ['invoice draft', 'post', () => '/api/invoices/drafts'],
      [
        'settlement record',
        'post',
        () => `/api/invoices/${finalizedInvoiceId}/settlement`,
      ],
      [
        'workshop invoice from order',
        'post',
        () => `/api/workshop/orders/${MISSING}/create-invoice`,
      ],
    ];
    it.each(moneyWrites)('refuses %s with 403', async (_n, method, url) => {
      await call(method, url(), bearers.ACCOUNTING, {}).expect(403);
    });

    // AUT-1352: credit-note writes are open to ACCOUNTING, so the guard lets the call through
    // to the service, which finds no such note.
    it('admits credit note finalize past the guard (404 for a missing note)', async () => {
      await call(
        'post',
        `/api/credit-notes/${MISSING}/finalize`,
        bearers.ACCOUNTING,
        { expectedVersion: 1, idempotencyKey: 'aut-1352-accounting-finalize' },
      ).expect(404);
    });

    it('leaves the finalized invoice without credit notes or settlement', async () => {
      expect(
        await suite.prisma.creditNote.count({
          where: { tenant_id: suite.tenantId },
        }),
      ).toBe(0);
    });

    const allowedReads: Array<[string, () => string]> = [
      ['credit note list', () => '/api/credit-notes?page=1'],
      [
        'invoice settlement',
        () => `/api/invoices/${finalizedInvoiceId}/settlement`,
      ],
      ['vehicle sale detail', () => `/api/vehicle-sales/${readableSaleId}`],
      [
        'credit notes of an invoice',
        () => `/api/invoices/${finalizedInvoiceId}/credit-notes`,
      ],
    ];
    it.each(allowedReads)(
      'keeps the allowed read %s (200)',
      async (_n, url) => {
        await call('get', url(), bearers.ACCOUNTING).expect(200);
      },
    );
  });

  describe.each(['OWNER', 'ADMIN', 'SALES'] as const)('role %s', (role) => {
    it('still finalizes a vehicle sale', async () => {
      const saleId = await seedDraftSale();
      const res = await call(
        'post',
        `/api/vehicle-sales/${saleId}/finalize`,
        bearers[role],
      ).expect(201);
      expect(res.body.invoice.invoice_number).toEqual(expect.any(String));
      const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
        where: { id: saleId },
      });
      expect(sale.status).not.toBe('DRAFT');
    });

    it('is not refused on workshop invoice from order', async () => {
      const res = await call(
        'post',
        `/api/workshop/orders/${MISSING}/create-invoice`,
        bearers[role],
        {},
      );
      expect(res.status).not.toBe(403);
    });

    it('may pay a purchase invoice unless the role is SALES (AUT-3257)', async () => {
      const res = await call(
        'patch',
        `/api/purchase-invoices/${MISSING}/pay`,
        bearers[role],
        {},
      );
      expect(res.status === 403).toBe(role === 'SALES');
    });
  });
});
