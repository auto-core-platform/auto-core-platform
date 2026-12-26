import { jest } from '@jest/globals';
import { Readable } from 'node:stream';
import request from 'supertest';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  createSiteRoleBearers,
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
  setSuiteCountry,
} from './helpers/vehicle-stock-suite.js';

const ROLES = ['SALES', 'TECH', 'ACCOUNTING'] as const;
const PDF = Buffer.from('%PDF-1.4\n% NoVA proof\n%%EOF\n');

/** AUT-4568: whether NoVA was already paid, per car, with an append-only history. */
describe('Vehicle NoVA status (e2e)', () => {
  let suite: VehicleStockSuite;
  const bearers = {} as Record<(typeof ROLES)[number], string>;
  const stored = new Map<string, Buffer>();
  // Same clock as the API: the payment day is never in the future.
  const dayFromToday = (offset: number) => {
    const date = new Date(Date.now() + offset * 86_400_000);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
    }).format(date);
  };

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
    const storage = suite.app.get(PdfStorage);
    jest
      .spyOn(storage, 'publishImmutableObject')
      .mockImplementation(async ({ key, body }) => {
        stored.set(key, body);
        return undefined as never;
      });
    jest
      .spyOn(storage, 'getPdfStream')
      .mockImplementation(
        async ({ key }) =>
          ({ stream: Readable.from(stored.get(key)!) }) as never,
      );
    Object.assign(bearers, await createSiteRoleBearers(suite, ROLES));
  });

  afterAll(async () => {
    await suite.prisma.vehicleNovaEntry.deleteMany({
      where: { tenant_id: suite.tenantId },
    });
    await disposeVehicleStockSuite(suite);
  });

  const http = () => suite.app.getHttpServer();
  const owner = () => `Bearer ${suite.authToken}`;
  const url = (vehicleId: string) =>
    `/api/vehicle-stock/${vehicleId}/nova-status`;
  const status = async (vehicleId: string, auth = owner()) =>
    (
      await request(http())
        .get(url(vehicleId))
        .set('Authorization', auth)
        .expect(200)
    ).body;
  const record = (vehicleId: string, body: object, auth = owner()) =>
    request(http()).post(url(vehicleId)).set('Authorization', auth).send(body);
  const receive = async (tag: string, extra?: Record<string, unknown>) => {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
      extra,
    });
    return {
      purchaseId: received.id as string,
      vehicleId: received.vehicle_id as string,
    };
  };

  it('shows paid with amount and source after the receipt of a purchase with contained NoVA', async () => {
    const { vehicleId } = await receive('NOVA01', {
      contained_nova_amount: 1450,
    });

    const result = await status(vehicleId);
    expect(result.status).toBe('PAID');
    expect(result.entries).toEqual([
      expect.objectContaining({
        status: 'PAID',
        amount: '1450.00',
        source: 'PURCHASE',
        paid_on: dayFromToday(0),
      }),
    ]);
  });

  it('keeps purchase price, cost basis and margin VAT as without contained NoVA', async () => {
    const withNova = await receive('NOVA02', { contained_nova_amount: 1450 });
    const without = await receive('NOVA03');

    const money = async (ids: { vehicleId: string; purchaseId: string }) => {
      const purchase = await suite.prisma.vehiclePurchase.findFirstOrThrow({
        where: { id: ids.purchaseId, tenant_id: suite.tenantId },
      });
      const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
        where: { id: ids.vehicleId, tenant_id: suite.tenantId },
      });
      const ledger = await suite.prisma.vehicleLedgerEntry.findMany({
        where: { vehicle_id: ids.vehicleId, tenant_id: suite.tenantId },
      });
      const sale = await request(http())
        .post('/api/vehicle-sales')
        .set('Authorization', owner())
        .send({
          vehicle_id: ids.vehicleId,
          customer_id: suite.buyerId,
          sale_price: 12000,
        })
        .expect(201);
      const preview = (
        await request(http())
          .get(`/api/vehicle-sales/${sale.body.id}`)
          .set('Authorization', owner())
          .expect(200)
      ).body;
      return {
        price: purchase.purchase_price.toFixed(2),
        costBasis: vehicle.stock_cost_basis?.toFixed(2),
        taxScheme: vehicle.tax_scheme,
        ledger: ledger.map((row) => [row.entry_type, row.amount.toFixed(2)]),
        costBasisPreview: preview.cost_basis_preview,
        marginVatPreview: preview.margin_vat_preview,
      };
    };

    const expected = await money(without);
    expect(expected.price).toBe('10000.00');
    expect(expected.marginVatPreview).toBeDefined();
    expect(await money(withNova)).toEqual(expected);
  });

  it('appends every manual change with user and time, and serves the document', async () => {
    const { vehicleId } = await receive('NOVA04');
    expect(await status(vehicleId)).toEqual({
      status: 'UNKNOWN',
      entries: [],
    });

    await record(vehicleId, { status: 'NOT_PAID' }).expect(201);
    await record(vehicleId, { status: 'EXEMPT', reason: 'Taxi' }).expect(201);
    const paid = await request(http())
      .post(url(vehicleId))
      .set('Authorization', owner())
      .field('status', 'PAID')
      .field('paid_on', dayFromToday(-1))
      .field('source', 'DEALER_REGISTRATION')
      .field('amount', '900.5')
      .attach('file', PDF, 'nova.pdf')
      .expect(201);

    expect(paid.body.status).toBe('PAID');
    expect(paid.body.entries.map((e: { status: string }) => e.status)).toEqual([
      'PAID',
      'EXEMPT',
      'NOT_PAID',
    ]);
    expect(paid.body.entries[0]).toMatchObject({
      amount: '900.50',
      document_filename: 'nova.pdf',
      source: 'DEALER_REGISTRATION',
    });
    expect(paid.body.entries[1].reason).toBe('Taxi');
    expect(paid.body.entries[0].created_at).toBeDefined();
    const user = await suite.prisma.vehicleNovaEntry.findFirstOrThrow({
      where: { id: paid.body.entries[0].id, tenant_id: suite.tenantId },
    });
    expect(user.created_by_user_id).not.toBeNull();

    const document = await request(http())
      .get(`${url(vehicleId)}/${paid.body.entries[0].id}/document`)
      .set('Authorization', owner())
      .expect(200);
    expect(document.headers['content-type']).toContain('application/pdf');
    await request(http())
      .get(`${url(vehicleId)}/${paid.body.entries[1].id}/document`)
      .set('Authorization', owner())
      .expect(404);
  });

  it('refuses incomplete or impossible entries', async () => {
    const { vehicleId } = await receive('NOVA05');
    const code = async (body: object) =>
      (await record(vehicleId, body).expect(400)).body.code;

    expect(await code({ status: 'PAID', source: 'MANUAL' })).toBe(
      'VEHICLE_NOVA_PAID_DETAILS_REQUIRED',
    );
    expect(
      await code({
        status: 'PAID',
        source: 'MANUAL',
        paid_on: dayFromToday(2),
      }),
    ).toBe('VEHICLE_NOVA_DATE_IN_FUTURE');
    expect(await code({ status: 'EXEMPT' })).toBe(
      'VEHICLE_NOVA_REASON_REQUIRED',
    );
    const withFile = await request(http())
      .post(url(vehicleId))
      .set('Authorization', owner())
      .field('status', 'NOT_PAID')
      .attach('file', PDF, 'nova.pdf')
      .expect(400);
    expect(withFile.body.code).toBe('VEHICLE_NOVA_DOCUMENT_NOT_ALLOWED');
    expect((await status(vehicleId)).entries).toEqual([]);
  });

  it('restores the earlier status when the receipt is cancelled and keeps both entries', async () => {
    const { vehicleId, purchaseId } = await receive('NOVA06', {
      contained_nova_amount: 800,
    });
    await request(http())
      .post(`/api/vehicle-purchases/${purchaseId}/reverse`)
      .set('Authorization', owner())
      .send({ reason: 'Fehleingabe' })
      .expect(201);

    // The car left stock, so the history is read from the table.
    const rows = await suite.prisma.vehicleNovaEntry.findMany({
      where: { vehicle_id: vehicleId, tenant_id: suite.tenantId },
      orderBy: [{ createdAt: 'asc' }],
    });
    expect(rows.map((row) => row.status)).toEqual(['PAID', 'UNKNOWN']);
  });

  it('lets sales record the status and refuses technicians and accounting', async () => {
    const { vehicleId } = await receive('NOVA07');

    await record(vehicleId, { status: 'NOT_PAID' }, bearers.SALES).expect(201);
    expect((await status(vehicleId, bearers.SALES)).status).toBe('NOT_PAID');
    for (const role of ['TECH', 'ACCOUNTING'] as const) {
      await request(http())
        .get(url(vehicleId))
        .set('Authorization', bearers[role])
        .expect(403);
      await record(vehicleId, { status: 'PAID' }, bearers[role]).expect(403);
    }
  });

  it('refuses NoVA for a German company and writes no entry on receipt', async () => {
    const { vehicleId } = await receive('NOVA08');
    const create = (tag: string, extra: Record<string, unknown>) =>
      request(http())
        .post('/api/vehicle-purchases')
        .set('Authorization', owner())
        .send({
          seller_type: 'VENDOR',
          vendor_id: suite.vendorId,
          vin: vin(tag),
          make: 'Volkswagen',
          model: 'Golf',
          year: 2018,
          purchase_price: 10000,
          tax_basis: 'DEALER_MARGIN',
          ...extra,
        });
    // Recorded while Austrian, received after the company is German.
    const draft = await create('NOVA09', {
      contained_nova_amount: 1450,
    }).expect(201);
    await setSuiteCountry(suite, 'DE');
    try {
      // Thunks: a supertest request must be awaited before the next one is built.
      for (const call of [
        () => request(http()).get(url(vehicleId)).set('Authorization', owner()),
        () => record(vehicleId, { status: 'NOT_PAID' }),
        () => create('NOVA10', { contained_nova_amount: 1 }),
        () =>
          request(http())
            .patch(`/api/vehicle-purchases/${draft.body.id}`)
            .set('Authorization', owner())
            .send({ contained_nova_amount: 2 }),
      ]) {
        const refused = await call().expect(403);
        expect(refused.body.code).toBe('CAPABILITY_UNAVAILABLE');
      }
      const received = await request(http())
        .post(`/api/vehicle-purchases/${draft.body.id}/receive`)
        .set('Authorization', owner())
        .send({})
        .expect(201);
      expect(
        await suite.prisma.vehicleNovaEntry.count({
          where: {
            tenant_id: suite.tenantId,
            vehicle_id: received.body.vehicle_id,
          },
        }),
      ).toBe(0);
    } finally {
      await setSuiteCountry(suite, 'AT');
    }
  });

  it('judges a draft by its own site when the active site is another one', async () => {
    const { lot, site } = await suite.createAdditionalLotSite({
      code: 'NOVADE',
      grantMembership: true,
      separateLegalEntity: true,
    });
    await suite.prisma.legalEntity.update({
      where: { id: site.legal_entity_id },
      data: { country_iso: 'DE' },
    });
    const draft = await request(http())
      .post('/api/vehicle-purchases')
      .set('Authorization', owner())
      .send({
        seller_type: 'VENDOR',
        vendor_id: suite.vendorId,
        vin: vin('NOVA11'),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: 10000,
        contained_nova_amount: 1450,
      })
      .expect(201);
    const patch = (body: object) =>
      request(http())
        .patch(`/api/vehicle-purchases/${draft.body.id}`)
        .set('Authorization', owner())
        .send(body);

    // Moved to the German site: the amount goes with no one there to see it.
    const moved = await patch({ site_id: site.id, location_id: lot.id }).expect(
      200,
    );
    expect(moved.body.contained_nova_amount).toBeNull();

    // The active site is still Austrian, the draft is German.
    const refused = await patch({ contained_nova_amount: 2 }).expect(403);
    expect(refused.body.code).toBe('CAPABILITY_UNAVAILABLE');
    await patch({ color: 'Blau' }).expect(200);
  });
});
