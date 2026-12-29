import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { buildFrozenSnapshot } from '../src/workshop/workshop-check-in-complete-write.js';
import { getWorkshopCheckInPdfCopy } from '../src/workshop/workshop-pdf-check-in-copy.js';
import { damageBlocks } from '../src/workshop/workshop-pdf-check-in.document.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const gpsFixture = new URL(
  '../src/common/media/fixtures/gps-oriented.jpg',
  import.meta.url,
);

jest.setTimeout(30000);

describe('Workshop check-in (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let otherAuthToken: string;
  let techToken: string;
  let orderId: string;
  let otherOrderId: string;
  const checkInId = '51500000-0000-4000-8000-000000000555';
  let lastUploadedCheckInBytes: Buffer | undefined;
  let lastSignatureBytes: Buffer | undefined;
  const mockMediaStorage: Partial<MechanicMediaStorage> = {
    uploadCheckInPhoto: jest.fn().mockImplementation(async (params) => {
      lastUploadedCheckInBytes = params.bytes;
      return {
        storageBucket: 'test-workshop-media-bucket',
        storageKey: `tenants/t/check-in/${params.objectId ?? 'photo'}.jpg`,
      };
    }),
    uploadCheckInSignature: jest.fn().mockImplementation(async (params) => {
      lastSignatureBytes = params.bytes;
      return {
        storageBucket: 'test-workshop-media-bucket',
        storageKey: `tenants/t/check-in/${params.objectId ?? 'signature'}.png`,
      };
    }),
    readObjectBytes: jest.fn().mockImplementation(async () => {
      if (lastSignatureBytes) {
        return lastSignatureBytes;
      }
      return Buffer.from('signature-png');
    }),
    generateSignedReadUrl: jest
      .fn()
      .mockResolvedValue('https://example.test/photo.jpg'),
    deleteObjectIfExists: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.WORKSHOP_MEDIA_BUCKET = 'test-workshop-media-bucket';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MechanicMediaStorage)
      .useValue(mockMediaStorage)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    const basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);

    const tenantA = await createTestTenant(basePrisma, 'aut555a');
    const tenantB = await createTestTenant(basePrisma, 'aut555b');
    tenantId = tenantA.tenantId;
    otherTenantId = tenantB.tenantId;
    authToken = createTestAuthToken(authService, tenantA);
    otherAuthToken = createTestAuthToken(authService, tenantB);
    techToken = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'TECH',
    );

    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const otherSiteId = await resolveTestMainSiteId(basePrisma, otherTenantId);

    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Pilot',
        last_name: 'Customer',
        email: `aut555-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        vin: `VIN-AUT555-${Date.now()}`,
        customer_id: customer.id,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-AUT555-${Date.now()}`,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        odometer: 125000,
        fuel_level: 40,
        status: 'INTAKE',
      },
    });
    orderId = order.id;

    const otherCustomer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenantId,
        first_name: 'Other',
        last_name: 'Tenant',
        email: `aut555-other-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const otherVehicle = await otherPrisma.vehicle.create({
      data: {
        tenant_id: otherTenantId,
        make: 'Audi',
        model: 'A3',
        year: 2019,
        vin: `VIN-AUT555-OTHER-${Date.now()}`,
        customer_id: otherCustomer.id,
      },
    });
    const otherOrder = await otherPrisma.workshopOrder.create({
      data: {
        tenant_id: otherTenantId,
        order_number: `WO-AUT555-OTHER-${Date.now()}`,
        site_id: otherSiteId,
        customer_id: otherCustomer.id,
        vehicle_id: otherVehicle.id,
        odometer: 90000,
        fuel_level: 70,
        status: 'INTAKE',
      },
    });
    otherOrderId = otherOrder.id;

    const authUser = await basePrisma.user.findUnique({
      where: { firebaseUid: tenantA.firebaseUid },
      select: { id: true },
    });
    if (!authUser) {
      throw new Error('Expected test auth user to exist');
    }
    await runWithTenantContext(tenantId, () =>
      seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Advisor Upload',
        role: 'SERVICE_ADVISOR',
        userId: authUser.id,
      }),
    );
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(app.get(PrismaService), tenantId);
    await cleanupTestTenantGraph(app.get(PrismaService), otherTenantId);
    await teardownTestApp(app);
  });

  it('creates, reads, and updates a draft check-in', async () => {
    const createRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ id: checkInId })
      .expect(201);

    expect(createRes.body.odometer).toBe(125000);
    expect(createRes.body.fuel_level).toBe(40);
    expect(createRes.body.status).toBe('DRAFT');
    expect(createRes.body.revision).toBe(1);

    const getRes = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(getRes.body.id).toBe(checkInId);

    const patchRes = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: 1,
        items_left: 'Umbrella in boot',
        key_count: 2,
        warning_lights: ['ABS'],
        odometer: 125010,
        fuel_level: 38,
        condition: {
          tyre_season: 'WINTER',
          exterior_notes: 'Light scratch rear bumper',
          interior_notes: '',
        },
        damage_markers: [
          {
            id: '51500000-0000-4000-8000-000000000556',
            zone_id: 'REAR_BUMPER',
            type: 'SCRATCH',
            note: 'Light scratch',
            media_ids: [],
          },
        ],
      })
      .expect(200);

    expect(patchRes.body.revision).toBe(2);
    expect(patchRes.body.items_left).toBe('Umbrella in boot');
    expect(patchRes.body.odometer).toBe(125010);
  });

  it('AUT-4041: a key tag from the Annahme is found by search and follows edits on the order', async () => {
    const server = app.getHttpServer();
    const get = (url: string, token = authToken) =>
      request(server).get(url).set('Authorization', `Bearer ${token}`);
    // An order of its own: the intake history of the shared one is counted further down.
    const seed = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
    });
    const { id: tagOrderId } = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-AUT4041-${Date.now()}`,
        site_id: seed.site_id,
        customer_id: seed.customer_id,
        vehicle_id: seed.vehicle_id,
        status: 'INTAKE',
      },
    });
    const draftUrl = `/api/workshop/orders/${tagOrderId}/check-in`;
    const orderUrl = `/api/workshop/orders/${tagOrderId}`;
    await request(server)
      .post(draftUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ id: '51500000-0000-4000-8000-000000004041' })
      .expect(201);
    const before = await get(draftUrl).expect(200);

    await request(server)
      .patch(draftUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: before.body.revision,
        key_tag: ' Haken 4041 ',
      })
      .expect(200);

    const order = await get(orderUrl).expect(200);
    expect(order.body.key_tag).toBe('Haken 4041');
    const search = '/api/workshop/orders?search=Haken%204041';
    const own = await get(search).expect(200);
    expect(own.body.data.map((row: { id: string }) => row.id)).toEqual([
      tagOrderId,
    ]);
    const foreign = await get(search, otherAuthToken).expect(200);
    expect(foreign.body.data).toEqual([]);

    await request(server)
      .patch(orderUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ keyTag: '7' })
      .expect(200);

    const after = await get(draftUrl).expect(200);
    expect(after.body.key_tag).toBe('7');
    expect(after.body.revision).toBe(before.body.revision + 2);
  });

  it('rejects unknown damage zone_id with CHECK_IN_ZONE_INVALID', async () => {
    const current = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const response = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: current.body.revision,
        damage_markers: [
          {
            id: '51500000-0000-4000-8000-000000000559',
            zone_id: 'hood',
            type: 'SCRATCH',
            note: '',
            media_ids: [],
          },
        ],
      })
      .expect(400);

    expect(response.body.code).toBe('CHECK_IN_ZONE_INVALID');
  });

  it('rejects unknown damage type with CHECK_IN_DAMAGE_TYPE_INVALID', async () => {
    const current = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const response = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: current.body.revision,
        damage_markers: [
          {
            id: '51500000-0000-4000-8000-000000000560',
            zone_id: 'BONNET',
            type: 'RUST',
            note: '',
            media_ids: [],
          },
        ],
      })
      .expect(400);

    expect(response.body.code).toBe('CHECK_IN_DAMAGE_TYPE_INVALID');
  });

  it('returns 200 on idempotent create retry with the same id', async () => {
    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ id: checkInId })
      .expect(200);
  });

  it('uploads CHECK_IN media and bumps revision', async () => {
    const before = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const bytes = await readFile(gpsFixture);
    const uploadRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .field('client_upload_id', '51500000-0000-4000-8000-000000000558')
      .field('purpose', 'CHECK_IN')
      .field('expected_revision', String(before.body.revision))
      .attach('file', bytes, 'check-in.jpg')
      .expect(201);

    expect(uploadRes.body.purpose).toBe('CHECK_IN');

    const after = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(after.body.revision).toBe(before.body.revision + 1);

    const listRes = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].id).toBe(uploadRes.body.id);
    expect(uploadRes.body.mime_type).toBe('image/jpeg');
    if (!lastUploadedCheckInBytes) {
      throw new Error('Expected check-in photo bytes to be stored');
    }
    const storedMeta = await sharp(lastUploadedCheckInBytes).metadata();
    expect(storedMeta.exif).toBeUndefined();

    const retryRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .field('client_upload_id', '51500000-0000-4000-8000-000000000558')
      .field('purpose', 'CHECK_IN')
      .field('expected_revision', String(after.body.revision))
      .attach('file', bytes, 'check-in.jpg')
      .expect(200);

    expect(retryRes.body.id).toBe(uploadRes.body.id);

    const afterRetry = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(afterRetry.body.revision).toBe(after.body.revision);
  });

  it('keeps the winning photo and cleans only losing objects on overlapping uploads', async () => {
    const deleteSpy = mockMediaStorage.deleteObjectIfExists as jest.Mock;
    const uploadSpy = mockMediaStorage.uploadCheckInPhoto as jest.Mock;
    deleteSpy.mockClear();
    uploadSpy.mockClear();

    const clientUploadId = '51500000-0000-4000-8000-000000000559';
    const before = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const bytes = await readFile(gpsFixture);
    const postUpload = () =>
      request(app.getHttpServer())
        .post(`/api/workshop/orders/${orderId}/check-in/media`)
        .set('Authorization', `Bearer ${authToken}`)
        .field('client_upload_id', clientUploadId)
        .field('purpose', 'CHECK_IN')
        .field('expected_revision', String(before.body.revision))
        .attach('file', bytes, 'check-in-overlap.jpg');

    const [first, second] = await Promise.all([postUpload(), postUpload()]);
    const statuses = [first.status, second.status];
    expect(statuses.some((status) => status === 200 || status === 201)).toBe(
      true,
    );
    expect(statuses.every((status) => [200, 201, 409].includes(status))).toBe(
      true,
    );

    const mediaRows = await prisma.workshopMedia.findMany({
      where: { tenant_id: tenantId, id: clientUploadId },
    });
    expect(mediaRows).toHaveLength(1);
    const winner = mediaRows[0];
    const uploaded: { storageBucket: string; storageKey: string }[] =
      await Promise.all(uploadSpy.mock.results.map((result) => result.value));
    expect(uploaded.map((object) => object.storageKey)).toContain(
      winner.storage_key,
    );
    expect(new Set(uploaded.map((object) => object.storageKey)).size).toBe(
      uploaded.length,
    );
    const losers = uploaded.filter(
      (object) => object.storageKey !== winner.storage_key,
    );
    expect(deleteSpy).toHaveBeenCalledTimes(losers.length);
    for (const object of losers) {
      expect(deleteSpy).toHaveBeenCalledWith(
        object.storageBucket,
        object.storageKey,
      );
    }
    expect(deleteSpy).not.toHaveBeenCalledWith(
      winner.storage_bucket,
      winner.storage_key,
    );
  });

  it('rejects completion without signature evidence', async () => {
    const before = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: before.body.revision,
        signature_media_id: '51500000-0000-4000-8000-000000000560',
        signed_by_name: 'Signer Example',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'de',
        acknowledged: true,
      })
      .expect(422)
      .expect((res) => {
        expect(res.body.code).toBe('CHECK_IN_SIGNATURE_REQUIRED');
      });
  });

  it('rejects completion when signature_media_id is a CHECK_IN photo', async () => {
    const before = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const photoBytes = await readFile(gpsFixture);
    const photoId = '51500000-0000-4000-8000-000000000561';
    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .field('client_upload_id', photoId)
      .field('purpose', 'CHECK_IN')
      .field('expected_revision', String(before.body.revision))
      .attach('file', photoBytes, {
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
      })
      .expect((res) => {
        expect([200, 201]).toContain(res.status);
      });

    const afterPhoto = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: afterPhoto.body.revision,
        signature_media_id: photoId,
        signed_by_name: 'Signer Example',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'de',
        acknowledged: true,
      })
      .expect(422)
      .expect((res) => {
        expect(res.body.code).toBe('CHECK_IN_SIGNATURE_REQUIRED');
      });
  });

  it('uploads CHECK_IN_SIGNATURE PNG and completes with evidence fields', async () => {
    const before = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const signatureBytes = await sharp({
      create: {
        width: 120,
        height: 60,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 0 },
      },
    })
      .png()
      .toBuffer();

    const signatureId = '51500000-0000-4000-8000-000000000560';
    const uploadRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .field('client_upload_id', signatureId)
      .field('purpose', 'CHECK_IN_SIGNATURE')
      .field('expected_revision', String(before.body.revision))
      .attach('file', signatureBytes, {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(201);

    expect(uploadRes.body.purpose).toBe('CHECK_IN_SIGNATURE');
    expect(uploadRes.body.mime_type).toBe('image/png');

    const afterUpload = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const completeRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: afterUpload.body.revision,
        signature_media_id: signatureId,
        signed_by_name: 'Signer Example',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'de',
        acknowledged: true,
      })
      .expect(200);

    expect(completeRes.body.status).toBe('COMPLETED');
    expect(completeRes.body.signed_by_name).toBe('Signer Example');
    expect(completeRes.body.signature_media_id).toBe(signatureId);
    expect(completeRes.body.signed_at).toBeTruthy();
    expect(completeRes.body.content_sha256).toHaveLength(64);

    const row = await prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
    });
    expect(row?.device_hash).toHaveLength(64);
    expect(row?.acknowledgement_text).toContain('Freigabe');

    const signatureRow = await prisma.workshopMedia.findFirst({
      where: {
        tenant_id: tenantId,
        check_in_id: row?.id,
        purpose: 'CHECK_IN_SIGNATURE',
      },
    });
    expect(signatureRow?.id).toBe(signatureId);
  });

  it('AUT-3909: WHEN intake values are corrected after signing THEN history names person, old and new value and the signed protocol is unchanged', async () => {
    const server = app.getHttpServer();
    const path = `/api/workshop/orders/${orderId}`;
    const auth = { Authorization: `Bearer ${authToken}` };
    const signed = await request(server)
      .get(`${path}/check-in`)
      .set(auth)
      .expect(200);
    expect(signed.body.status).toBe('COMPLETED');
    // Signing put the signed km and fuel on the order (AUT-3904).
    const before = await request(server).get(path).set(auth).expect(200);

    const patched = await request(server)
      .patch(path)
      .set(auth)
      .send({
        callbackPhone: ' +43 660 9999999 ',
        approvalLimitCents: 35000,
        odometer: 125400,
        fuelLevel: 55,
      })
      .expect(200);
    expect(patched.body).toMatchObject({
      callback_phone: '+43 660 9999999',
      approval_limit_cents: 35000,
      odometer: 125400,
      fuel_level: 55,
    });

    const history = await request(server)
      .get(`${path}/intake-changes`)
      .set(auth)
      .expect(200);
    expect(history.body.data).toHaveLength(1);
    expect(history.body.data[0].actorName).toBe('Advisor Upload');
    expect(history.body.data[0].changes).toEqual([
      { field: 'callbackPhone', before: null, after: '+43 660 9999999' },
      { field: 'approvalLimitCents', before: null, after: '35000' },
      {
        field: 'odometer',
        before: String(before.body.odometer),
        after: '125400',
      },
      {
        field: 'fuelLevel',
        before: String(before.body.fuel_level),
        after: '55',
      },
    ]);

    const after = await request(server)
      .get(`${path}/check-in`)
      .set(auth)
      .expect(200);
    for (const key of [
      'odometer',
      'fuel_level',
      'content_sha256',
      'signed_at',
      'revision',
    ]) {
      expect(after.body[key]).toEqual(signed.body[key]);
    }
  });

  it('AUT-3909: WHEN the odometer is below the last reading THEN it needs a confirmation, and the vehicle record follows', async () => {
    const server = app.getHttpServer();
    const path = `/api/workshop/orders/${orderId}`;
    const auth = { Authorization: `Bearer ${authToken}` };

    const refused = await request(server)
      .patch(path)
      .set(auth)
      .send({ odometer: 124000 })
      .expect(409);
    expect(refused.body.code).toBe('WORKSHOP_ORDER_ODOMETER_LOWER');
    expect(refused.body.lastOdometer).toBe('125400');

    await request(server)
      .patch(path)
      .set(auth)
      .send({ odometer: 124000, confirmLowerOdometer: true })
      .expect(200);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
      select: { odometer: true, vehicle: { select: { mileage: true } } },
    });
    expect(order.odometer).toBe(124000);
    expect(order.vehicle.mileage).toBe(124000);
  });

  it('AUT-3909: WHEN km and fuel are corrected while the Annahme is still a draft THEN the draft follows and signing keeps them', async () => {
    const source = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
      select: { customer_id: true, vehicle_id: true, site_id: true },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-AUT3909-DRAFT-${Date.now()}`,
        ...source,
        status: 'INTAKE',
        odometer: 130000,
        fuel_level: 20,
      },
    });
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${authToken}` };
    const path = `/api/workshop/orders/${order.id}`;
    const draft = await request(server)
      .post(`${path}/check-in`)
      .set(auth)
      .send({ id: '51500000-0000-4000-8000-000000003909' })
      .expect(201);

    await request(server)
      .patch(path)
      .set(auth)
      .send({ odometer: 130500, fuelLevel: 80 })
      .expect(200);

    const followed = await request(server)
      .get(`${path}/check-in`)
      .set(auth)
      .expect(200);
    expect(followed.body).toMatchObject({
      status: 'DRAFT',
      odometer: 130500,
      fuel_level: 80,
      revision: draft.body.revision + 1,
    });

    await signDraft(
      `${path}/check-in`,
      followed.body.revision,
      '51500000-0000-4000-8000-000000003910',
    );

    const protocol = await request(server)
      .get(`${path}/check-in`)
      .set(auth)
      .expect(200);
    expect(protocol.body).toMatchObject({
      status: 'COMPLETED',
      odometer: 130500,
      fuel_level: 80,
    });
    const signed = await request(server).get(path).set(auth).expect(200);
    expect(signed.body).toMatchObject({ odometer: 130500, fuel_level: 80 });
  });

  it('AUT-3909: rejects technicians, other tenants, invalid values and mixed requests', async () => {
    const server = app.getHttpServer();
    const path = `/api/workshop/orders/${orderId}`;
    const tech = { Authorization: techToken };
    await request(server)
      .patch(path)
      .set(tech)
      .send({ callbackPhone: '+43 1' })
      .expect(403);
    await request(server).get(`${path}/intake-changes`).set(tech).expect(403);

    const foreign = { Authorization: `Bearer ${otherAuthToken}` };
    await request(server)
      .patch(path)
      .set(foreign)
      .send({ callbackPhone: '+43 1' })
      .expect(404);
    await request(server)
      .get(`${path}/intake-changes`)
      .set(foreign)
      .expect(404);

    const auth = { Authorization: `Bearer ${authToken}` };
    for (const body of [
      { odometer: null },
      { fuelLevel: 101 },
      { approvalLimitCents: -1 },
    ]) {
      await request(server).patch(path).set(auth).send(body).expect(400);
    }
    const mixed = await request(server)
      .patch(path)
      .set(auth)
      .send({ fuelLevel: 10, mechanicId: null })
      .expect(400);
    expect(mixed.body.code).toBe('WORKSHOP_ORDER_INTAKE_VALUES_SEPARATE');
  });

  it('AUT-3909: WHEN the order is invoiced THEN the values can no longer be changed', async () => {
    const source = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
      select: { customer_id: true, vehicle_id: true, site_id: true },
    });
    const invoiced = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-AUT3909-${Date.now()}`,
        ...source,
        status: 'INVOICED',
      },
    });
    const res = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${invoiced.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ callbackPhone: '+43 1' })
      .expect(409);
    expect(res.body.code).toBe('WORKSHOP_ORDER_ALREADY_INVOICED');
  });

  it('AUT-1815: WHEN an order without km/fuel is checked in THEN the draft is empty, completing needs both and the order receives them', async () => {
    const first = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { customer_id: true, site_id: true },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-AUT1815-${Date.now()}`,
        customer_id: first.customer_id,
      },
    });
    const bareOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-AUT1815-${Date.now()}`,
        site_id: first.site_id,
        customer_id: first.customer_id,
        vehicle_id: vehicle.id,
        status: 'INTAKE',
      },
    });
    expect(bareOrder.odometer).toBeNull();
    expect(bareOrder.fuel_level).toBeNull();
    const base = `/api/workshop/orders/${bareOrder.id}/check-in`;

    const createRes = await request(app.getHttpServer())
      .post(base)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ id: '51500000-0000-4000-8000-000000001815' })
      .expect(201);
    expect(createRes.body.odometer).toBeNull();
    expect(createRes.body.fuel_level).toBeNull();

    const signatureId = '51500000-0000-4000-8000-000000001816';
    const signatureBytes = await sharp({
      create: {
        width: 120,
        height: 60,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    const uploadRes = await request(app.getHttpServer())
      .post(`${base}/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .field('client_upload_id', signatureId)
      .field('purpose', 'CHECK_IN_SIGNATURE')
      .field('expected_revision', String(createRes.body.revision))
      .attach('file', signatureBytes, {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(201);
    expect(uploadRes.body.purpose).toBe('CHECK_IN_SIGNATURE');

    const completeBody = (revision: number) => ({
      expected_revision: revision,
      signature_media_id: signatureId,
      signed_by_name: 'Signer Example',
      acknowledgement_version: 'check-in-signature-v1',
      acknowledgement_locale: 'de',
      acknowledged: true,
    });
    const draft = await request(app.getHttpServer())
      .get(base)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const refused = await request(app.getHttpServer())
      .post(`${base}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(completeBody(draft.body.revision))
      .expect(422);
    expect(refused.body.code).toBe('CHECK_IN_VEHICLE_VALUES_REQUIRED');

    const patched = await request(app.getHttpServer())
      .patch(base)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: draft.body.revision,
        odometer: 87000,
        fuel_level: 25,
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`${base}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(completeBody(patched.body.revision))
      .expect(200);

    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: bareOrder.id, tenant_id: tenantId },
    });
    expect(stored.odometer).toBe(87000);
    expect(stored.fuel_level).toBe(25);
  });

  it('AUT-3912: WHEN km and fuel are not readable THEN intake and signature pass without numbers and km can be added later', async () => {
    const first = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { customer_id: true },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Superb',
        year: 2019,
        vin: `VIN-AUT3912-${Date.now()}`,
        customer_id: first.customer_id,
        mileage: 90000,
      },
    });
    const auth = { Authorization: `Bearer ${authToken}` };
    const created = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set(auth)
      .send({
        customerId: first.customer_id,
        vehicleId: vehicle.id,
        odometerUnreadable: true,
        fuelLevelUnreadable: true,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      odometer: null,
      fuel_level: null,
      odometer_unreadable: true,
      fuel_level_unreadable: true,
    });

    const base = `/api/workshop/orders/${created.body.id}/check-in`;
    const draft = await request(app.getHttpServer())
      .post(base)
      .set(auth)
      .send({ id: '51500000-0000-4000-8000-000000003912' })
      .expect(201);
    expect(draft.body).toMatchObject({
      odometer_unreadable: true,
      fuel_level_unreadable: true,
    });
    await signDraft(
      base,
      draft.body.revision,
      '51500000-0000-4000-8000-000000003913',
    );

    const signed = await request(app.getHttpServer())
      .get(base)
      .set(auth)
      .expect(200);
    expect(signed.body).toMatchObject({
      status: 'COMPLETED',
      odometer: null,
      fuel_level: null,
    });
    const row = await prisma.workshopCheckIn.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_order_id: created.body.id },
    });
    expect(row.snapshot_json).toMatchObject({
      odometer: null,
      fuel_level: null,
    });
    const stored = await prisma.vehicle.findFirstOrThrow({
      where: { id: vehicle.id, tenant_id: tenantId },
    });
    expect(stored.mileage).toBe(90000);

    const added = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${created.body.id}`)
      .set(auth)
      .send({ odometer: 91000 })
      .expect(200);
    expect(added.body.odometer).toBe(91000);
  });

  /** Uploads the signature and completes the Annahme draft at `base`. */
  async function signDraft(
    base: string,
    expectedRevision: number,
    signatureId: string,
  ) {
    const auth = { Authorization: `Bearer ${authToken}` };
    const signatureBytes = await sharp({
      create: {
        width: 120,
        height: 60,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    await request(app.getHttpServer())
      .post(`${base}/media`)
      .set(auth)
      .field('client_upload_id', signatureId)
      .field('purpose', 'CHECK_IN_SIGNATURE')
      .field('expected_revision', String(expectedRevision))
      .attach('file', signatureBytes, {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(201);
    const draft = await request(app.getHttpServer())
      .get(base)
      .set(auth)
      .expect(200);
    await request(app.getHttpServer())
      .post(`${base}/complete`)
      .set(auth)
      .send({
        expected_revision: draft.body.revision,
        signature_media_id: signatureId,
        signed_by_name: 'Signer Example',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'de',
        acknowledged: true,
      })
      .expect(200);
  }

  async function signCheckIn(params: {
    suffix: string;
    vehicleMileage: number;
    orderValues: { odometer: number; fuel_level: number };
    signedValues: { odometer: number; fuel_level: number };
  }) {
    const first = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { customer_id: true, site_id: true },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2019,
        vin: `VIN-AUT3904-${params.suffix}-${Date.now()}`,
        customer_id: first.customer_id,
        mileage: params.vehicleMileage,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-AUT3904-${params.suffix}-${Date.now()}`,
        site_id: first.site_id,
        customer_id: first.customer_id,
        vehicle_id: vehicle.id,
        status: 'INTAKE',
        ...params.orderValues,
      },
    });
    const base = `/api/workshop/orders/${order.id}/check-in`;
    const auth = { Authorization: `Bearer ${authToken}` };

    const created = await request(app.getHttpServer())
      .post(base)
      .set(auth)
      .send({ id: `51500000-0000-4000-8000-0000039040${params.suffix}` })
      .expect(201);
    const patched = await request(app.getHttpServer())
      .patch(base)
      .set(auth)
      .send({
        expected_revision: created.body.revision,
        ...params.signedValues,
      })
      .expect(200);
    await signDraft(
      base,
      patched.body.revision,
      `51500000-0000-4000-8000-0000039041${params.suffix}`,
    );

    const readOrder = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${order.id}`)
      .set(auth)
      .expect(200);
    const readVehicle = await request(app.getHttpServer())
      .get(`/api/vehicles/${vehicle.id}`)
      .set(auth)
      .expect(200);
    const protocol = await request(app.getHttpServer())
      .get(base)
      .set(auth)
      .expect(200);
    return {
      orderId: order.id,
      vehicleId: vehicle.id,
      order: readOrder.body,
      vehicle: readVehicle.body,
      protocol: protocol.body,
    };
  }

  const auditDiffs = async (entityType: string, entityId: string) =>
    (
      await prisma.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: entityType,
          entity_id: entityId,
          action: 'UPDATE',
        },
      })
    ).map((row) => ({ before: row.before, after: row.after }));

  it('AUT-3904: WHEN km and fuel are corrected and signed THEN order, vehicle and protocol carry them and the audit log has old and new', async () => {
    const result = await signCheckIn({
      suffix: '01',
      vehicleMileage: 120000,
      orderValues: { odometer: 120000, fuel_level: 50 },
      signedValues: { odometer: 125000, fuel_level: 75 },
    });

    expect(result.protocol).toMatchObject({
      status: 'COMPLETED',
      odometer: 125000,
      fuel_level: 75,
    });
    expect(result.order).toMatchObject({ odometer: 125000, fuel_level: 75 });
    expect(result.vehicle.mileage).toBe(125000);

    expect(await auditDiffs('WorkshopOrder', result.orderId)).toContainEqual({
      before: expect.objectContaining({ odometer: 120000, fuel_level: 50 }),
      after: expect.objectContaining({ odometer: 125000, fuel_level: 75 }),
    });
    expect(await auditDiffs('Vehicle', result.vehicleId)).toContainEqual({
      before: expect.objectContaining({ mileage: 120000 }),
      after: expect.objectContaining({ mileage: 125000 }),
    });
  });

  it('AUT-3904: WHEN the signed km are below the vehicle record THEN the order takes them and the vehicle is not lowered', async () => {
    const result = await signCheckIn({
      suffix: '02',
      vehicleMileage: 130000,
      orderValues: { odometer: 130000, fuel_level: 50 },
      signedValues: { odometer: 125000, fuel_level: 25 },
    });

    expect(result.order).toMatchObject({ odometer: 125000, fuel_level: 25 });
    expect(result.protocol.odometer).toBe(125000);
    expect(result.vehicle.mileage).toBe(130000);
    expect(await auditDiffs('Vehicle', result.vehicleId)).toEqual([]);
  });

  it('AUT-3908: WHEN a damage and a photo are removed before signing THEN they are gone from the draft and the PDF, and nothing can be removed after completion', async () => {
    const first = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
      select: { customer_id: true, site_id: true },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Seat',
        model: 'Leon',
        year: 2021,
        vin: `VIN-AUT3908-${Date.now()}`,
        customer_id: first.customer_id,
      },
    });
    const removalOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-AUT3908-${Date.now()}`,
        site_id: first.site_id,
        customer_id: first.customer_id,
        vehicle_id: vehicle.id,
        odometer: 12000,
        fuel_level: 50,
        status: 'INTAKE',
      },
    });
    const base = `/api/workshop/orders/${removalOrder.id}/check-in`;
    const auth = { Authorization: `Bearer ${authToken}` };
    const created = await request(app.getHttpServer())
      .post(base)
      .set(auth)
      .send({ id: '51500000-0000-4000-8000-a00000003908' })
      .expect(201);

    const keptPhotoId = '51500000-0000-4000-8000-a00000003909';
    const removedPhotoId = '51500000-0000-4000-8000-a00000003910';
    const bytes = await readFile(gpsFixture);
    let revision: number = created.body.revision;
    for (const photoId of [keptPhotoId, removedPhotoId]) {
      await request(app.getHttpServer())
        .post(`${base}/media`)
        .set(auth)
        .field('client_upload_id', photoId)
        .field('purpose', 'CHECK_IN')
        .field('expected_revision', String(revision))
        .attach('file', bytes, 'check-in.jpg')
        .expect(201);
      revision += 1;
    }

    const bumper = {
      id: '51500000-0000-4000-8000-a00000003912',
      zone_id: 'FRONT_BUMPER',
      type: 'SCRATCH',
      note: 'real damage',
      media_ids: [keptPhotoId, removedPhotoId],
    };
    const invented = {
      id: '51500000-0000-4000-8000-a00000003913',
      zone_id: 'REAR_BUMPER',
      type: 'DENT',
      note: 'tapped by mistake',
      media_ids: [],
    };
    const both = await request(app.getHttpServer())
      .patch(base)
      .set(auth)
      .send({ expected_revision: revision, damage_markers: [bumper, invented] })
      .expect(200);
    const one = await request(app.getHttpServer())
      .patch(base)
      .set(auth)
      .send({
        expected_revision: both.body.revision,
        damage_markers: [bumper],
      })
      .expect(200);

    await request(app.getHttpServer())
      .delete(
        `${base}/media/${removedPhotoId}?expected_revision=${one.body.revision}`,
      )
      .set('Authorization', techToken)
      .expect(403);
    await request(app.getHttpServer())
      .delete(
        `${base}/media/${removedPhotoId}?expected_revision=${one.body.revision}`,
      )
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(404);
    const stale = await request(app.getHttpServer())
      .delete(
        `${base}/media/${removedPhotoId}?expected_revision=${one.body.revision - 1}`,
      )
      .set(auth)
      .expect(409);
    expect(stale.body.code).toBe('CHECK_IN_CONFLICT');

    const deleteSpy = mockMediaStorage.deleteObjectIfExists as jest.Mock;
    deleteSpy.mockClear();
    const removed = await request(app.getHttpServer())
      .delete(
        `${base}/media/${removedPhotoId}?expected_revision=${one.body.revision}`,
      )
      .set(auth)
      .expect(200);
    expect(removed.body).toEqual({ revision: one.body.revision + 1 });
    expect(deleteSpy).toHaveBeenCalledTimes(1);

    const gone = await request(app.getHttpServer())
      .delete(
        `${base}/media/${removedPhotoId}?expected_revision=${removed.body.revision}`,
      )
      .set(auth)
      .expect(404);
    expect(gone.body.code).toBe('CHECK_IN_MEDIA_NOT_FOUND');

    const list = await request(app.getHttpServer())
      .get(`${base}/media`)
      .set(auth)
      .expect(200);
    expect(list.body.data.map((item: { id: string }) => item.id)).toEqual([
      keptPhotoId,
    ]);
    const draft = await request(app.getHttpServer())
      .get(base)
      .set(auth)
      .expect(200);
    expect(draft.body.damage_markers_json).toEqual([
      { ...bumper, media_ids: [keptPhotoId] },
    ]);

    const signatureId = '51500000-0000-4000-8000-a00000003911';
    const signature = await sharp({
      create: {
        width: 120,
        height: 60,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    await request(app.getHttpServer())
      .post(`${base}/media`)
      .set(auth)
      .field('client_upload_id', signatureId)
      .field('purpose', 'CHECK_IN_SIGNATURE')
      .field('expected_revision', String(draft.body.revision))
      .attach('file', signature, {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(201);
    const completed = await request(app.getHttpServer())
      .post(`${base}/complete`)
      .set(auth)
      .send({
        expected_revision: draft.body.revision + 1,
        signature_media_id: signatureId,
        signed_by_name: 'Signer Example',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'de',
        acknowledged: true,
      })
      .expect(200);

    const existing = await prisma.workshopCheckIn.findFirstOrThrow({
      where: { tenant_id: tenantId, id: completed.body.id },
    });
    const { snapshot } = await buildFrozenSnapshot(prisma, {
      tenantId,
      siteId: first.site_id!,
      existing,
      completedAt: new Date(),
      completedByUserId: null,
      signature: {
        media_id: signatureId,
        content_sha256: 'a'.repeat(64),
        signed_by_name: 'Signer Example',
        signed_at: new Date(),
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_text: 'Freigabe',
      },
    });
    const printed = JSON.stringify(
      damageBlocks(
        {
          snapshot,
          embedded: { photoDataUrls: {}, signatureDataUrl: '' },
        },
        { [keptPhotoId]: 'kept.jpg', [removedPhotoId]: 'removed.jpg' },
        getWorkshopCheckInPdfCopy('de'),
      ),
    );
    expect(printed).toContain('real damage');
    expect(printed).toContain('kept.jpg');
    expect(printed).not.toContain('tapped by mistake');
    expect(printed).not.toContain('removed.jpg');

    const locked = await request(app.getHttpServer())
      .delete(
        `${base}/media/${keptPhotoId}?expected_revision=${completed.body.revision}`,
      )
      .set(auth)
      .expect(409);
    expect(locked.body.code).toBe('CHECK_IN_COMPLETED');
  });

  it('returns 200 with JSON null and application/json when an in-tenant order has no check-in', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${otherOrderId}/check-in`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(200);

    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.text).toBe('null');
    expect(res.body).toBeNull();
  });

  it('isolates check-in reads across tenants and returns 404 for missing orders', async () => {
    await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/api/workshop/orders/${otherOrderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get('/api/workshop/orders/00000000-0000-4000-8000-000000000404/check-in')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);
  });

  it('returns 403 when a caller without permission requests check-in', async () => {
    await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', techToken)
      .expect(403);
  });
});
