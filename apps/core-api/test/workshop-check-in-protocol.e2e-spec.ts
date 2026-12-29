import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import { FakeEmailProvider } from '../src/notifications/email/fake-email-provider.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { lettersAndDigits, readPdfText } from './pdf-text-test-utils.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const INTERNAL_NOTE = 'Kulanz vom Chef zugesagt';
const MECHANIC_NOTE = 'Interne Mechanikernotiz';
const TASK_TITLE = 'Bremsen pruefen';
const REQUEST = 'Bremsen quietschen beim Anfahren';

describe('Workshop check-in protocol for the customer (e2e, AUT-3907)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let tenantA: TestTenantResult;
  let authToken: string;
  let otherAuthToken: string;
  let techToken: string;
  let siteId: string;
  let customerId: string;
  let orderId: string;
  let mailer: FakeEmailProvider;
  let photoBytes: Buffer;
  const env = { ...process.env };
  /** Signatures are read back and checked against their digest, so the mock keeps what was stored. */
  const storedSignatures = new Map<string, Buffer>();
  const mockMediaStorage: Partial<MechanicMediaStorage> = {
    uploadCheckInPhoto: jest.fn().mockImplementation(async (params) => ({
      storageBucket: 'test-workshop-media-bucket',
      storageKey: `tenants/t/check-in/${params.objectId ?? 'photo'}.jpg`,
    })),
    uploadCheckInSignature: jest.fn().mockImplementation(async (params) => {
      const storageKey = `tenants/t/check-in/${params.objectId ?? 'signature'}.png`;
      storedSignatures.set(storageKey, params.bytes);
      return { storageBucket: 'test-workshop-media-bucket', storageKey };
    }),
    readObjectBytes: jest
      .fn()
      .mockImplementation(
        async (_bucket, key) => storedSignatures.get(key) ?? photoBytes,
      ),
    generateSignedReadUrl: jest
      .fn()
      .mockResolvedValue('https://example.test/photo.jpg'),
    deleteObjectIfExists: jest.fn().mockResolvedValue(undefined),
  };

  const protocolUrl = (id: string) =>
    `/api/workshop/orders/${id}/check-in/protocol`;

  const downloadPdf = async (id: string, token = authToken) => {
    const res = await request(app.getHttpServer())
      .get(`${protocolUrl(id)}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    const { text } = await readPdfText(res.body as Buffer);
    // pdf.js drops some punctuation glyphs, so wording is compared on letters and digits.
    return lettersAndDigits(text);
  };

  const createOrder = async (number: string) => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: 'W-1234X',
        vin: `VIN-${number}-${Date.now()}`,
        customer_id: customerId,
      },
    });
    return prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `${number}-${Date.now()}`,
        site_id: siteId,
        customer_id: customerId,
        vehicle_id: vehicle.id,
        odometer: 125000,
        fuel_level: 40,
        status: 'INTAKE',
        reported_issue: REQUEST,
        notes: INTERNAL_NOTE,
        pickup_promised_at: new Date(Date.now() + 86_400_000),
        callback_phone: '+43 660 1112223',
        approval_limit_cents: 35000,
        tasks: {
          create: {
            tenant_id: tenantId,
            title: TASK_TITLE,
            mechanic_notes: MECHANIC_NOTE,
          },
        },
      },
    });
  };

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.WORKSHOP_MEDIA_BUCKET = 'test-workshop-media-bucket';
    photoBytes = await sharp({
      create: {
        width: 120,
        height: 60,
        channels: 4,
        background: { r: 200, g: 0, b: 0, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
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
    mailer = app.get(FakeEmailProvider, { strict: false });

    base = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);
    tenantA = await createTestTenant(base, 'aut3907a');
    const tenantB = await createTestTenant(base, 'aut3907b');
    tenantId = tenantA.tenantId;
    otherTenantId = tenantB.tenantId;
    authToken = createTestAuthToken(authService, tenantA);
    otherAuthToken = createTestAuthToken(authService, tenantB);
    techToken = await createMemberBearer(base, authService, tenantA, 'TECH');
    prisma = createTenantAwarePrisma(base, tenantId);
    siteId = await resolveTestMainSiteId(base, tenantId);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Pilot',
        last_name: 'Customer',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        email: 'pilot.customer@example.com',
        contact_email_ok: true,
      },
    });
    customerId = customer.id;
    const user = await base.user.findUniqueOrThrow({
      where: { firebaseUid: tenantA.firebaseUid },
      select: { id: true },
    });
    await runWithTenantContext(tenantId, () =>
      seedTestEmployee(base, {
        tenantId,
        name: 'Advisor',
        role: 'SERVICE_ADVISOR',
        userId: user.id,
      }),
    );
    orderId = (await createOrder('WO-AUT3907')).id;
  });

  afterAll(async () => {
    process.env = env;
    await cleanupTestTenantGraph(base, tenantId);
    await cleanupTestTenantGraph(base, otherTenantId);
    await teardownTestApp(app);
  });

  beforeEach(() => {
    mailer.reset();
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'noreply@example.com';
  });

  it('refuses the protocol while the check-in is a draft', async () => {
    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/check-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ id: '39070000-0000-4000-8000-000000000001' })
      .expect(201);
    const res = await request(app.getHttpServer())
      .get(`${protocolUrl(orderId)}/pdf`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);
    expect(res.body.code).toBe('CHECK_IN_PROTOCOL_NOT_COMPLETED');
  });

  it('WHEN the check-in is signed THEN the customer PDF holds request, condition and commitments, and nothing internal', async () => {
    const checkInUrl = `/api/workshop/orders/${orderId}/check-in`;
    await request(app.getHttpServer())
      .patch(checkInUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: 1,
        items_left: 'Regenschirm',
        key_count: 2,
        damage_markers: [
          {
            id: '39070000-0000-4000-8000-000000000002',
            zone_id: 'REAR_BUMPER',
            type: 'SCRATCH',
            note: 'Kratzer links',
            media_ids: [],
          },
        ],
      })
      .expect(200);
    const signatureId = '39070000-0000-4000-8000-000000000003';
    await request(app.getHttpServer())
      .post(`${checkInUrl}/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .field('client_upload_id', signatureId)
      .field('purpose', 'CHECK_IN_SIGNATURE')
      .field('expected_revision', '2')
      .attach('file', photoBytes, {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(201);
    const draft = await request(app.getHttpServer())
      .get(checkInUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`${checkInUrl}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: draft.body.revision,
        signature_media_id: signatureId,
        signed_by_name: 'Pilot Customer',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'de',
        acknowledged: true,
      })
      .expect(200);

    const text = await downloadPdf(orderId);
    for (const expected of [
      'Annahmeprotokoll',
      'Pilot Customer',
      'Golf',
      'W-1234X',
      REQUEST,
      '125.000 km',
      '40%',
      'Schlüsselanzahl: 2',
      'Regenschirm',
      'Kratzer links',
      'Zugesagte Abholung',
      '+43 660 1112223',
      '350,00',
      'Ersatzwagen: Keiner',
      'Kundenbestätigung',
    ]) {
      // Headings are upper-cased by CSS.
      expect(text.toLowerCase()).toContain(
        lettersAndDigits(expected).toLowerCase(),
      );
    }
    for (const forbidden of [
      INTERNAL_NOTE,
      MECHANIC_NOTE,
      TASK_TITLE,
      'INTERNES DOKUMENT',
    ]) {
      expect(text.toLowerCase()).not.toContain(
        lettersAndDigits(forbidden).toLowerCase(),
      );
    }
  });

  it('keeps the signed content when the work order changes afterwards', async () => {
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: {
        reported_issue: 'Nachtraeglich geaendert',
        approval_limit_cents: 99900,
      },
    });
    const text = await downloadPdf(orderId);
    expect(text).toContain(lettersAndDigits(REQUEST));
    expect(text).toContain('35000');
    expect(text).not.toContain('Nachtraeglichgeaendert');
  });

  it('mails the protocol as a PDF attachment to the stored address, only on request', async () => {
    expect(mailer.sent).toHaveLength(0);
    const res = await request(app.getHttpServer())
      .post(`${protocolUrl(orderId)}/email`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(res.body).toEqual({ sentTo: 'pilot.customer@example.com' });
    expect(mailer.sent).toHaveLength(1);
    const [{ message }] = mailer.sent;
    expect(message.to).toBe('pilot.customer@example.com');
    expect(message.subject).toContain('Annahmeprotokoll');
    expect(message.attachments).toHaveLength(1);
    const attached = await readPdfText(message.attachments![0].content);
    expect(lettersAndDigits(attached.text)).not.toContain(
      lettersAndDigits(INTERNAL_NOTE),
    );
  });

  it.each([
    [
      'missing',
      { email: null, contact_email_ok: false },
      'CHECK_IN_PROTOCOL_EMAIL_MISSING',
    ],
    [
      'not confirmed',
      { email: 'pilot.customer@example.com', contact_email_ok: false },
      'CHECK_IN_PROTOCOL_EMAIL_NOT_CONFIRMED',
    ],
  ])(
    'refuses to mail when the address is %s and names it',
    async (_label, data, code) => {
      await prisma.customer.update({ where: { id: customerId }, data });
      const res = await request(app.getHttpServer())
        .post(`${protocolUrl(orderId)}/email`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);
      expect(res.body.code).toBe(code);
      expect(mailer.sent).toHaveLength(0);
      await prisma.customer.update({
        where: { id: customerId },
        data: {
          email: 'pilot.customer@example.com',
          contact_email_ok: true,
        },
      });
    },
  );

  it('reports an undeliverable mail when sending is switched off', async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'off';
    const res = await request(app.getHttpServer())
      .post(`${protocolUrl(orderId)}/email`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(422);
    expect(res.body.code).toBe('CHECK_IN_PROTOCOL_EMAIL_NOT_DELIVERED');
    expect(mailer.sent).toHaveLength(0);
  });

  it('returns 403 for a technician and 404 across tenants', async () => {
    await request(app.getHttpServer())
      .get(`${protocolUrl(orderId)}/pdf`)
      .set('Authorization', techToken)
      .expect(403);
    await request(app.getHttpServer())
      .post(`${protocolUrl(orderId)}/email`)
      .set('Authorization', techToken)
      .expect(403);
    await request(app.getHttpServer())
      .get(`${protocolUrl(orderId)}/pdf`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post(`${protocolUrl(orderId)}/email`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(404);
    expect(mailer.sent).toHaveLength(0);
  });

  it('AUT-3927: WHEN signed in English by a customer without a language THEN the whole protocol is English', async () => {
    const englishOrderId = (await createOrder('WO-AUT3927')).id;
    const url = `/api/workshop/orders/${englishOrderId}/check-in`;
    await request(app.getHttpServer())
      .post(url)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ id: '39270000-0000-4000-8000-000000000001' })
      .expect(201);
    const signatureId = '39270000-0000-4000-8000-000000000002';
    await request(app.getHttpServer())
      .post(`${url}/media`)
      .set('Authorization', `Bearer ${authToken}`)
      .field('client_upload_id', signatureId)
      .field('purpose', 'CHECK_IN_SIGNATURE')
      .field('expected_revision', '1')
      .attach('file', photoBytes, {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(201);
    const draft = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`${url}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expected_revision: draft.body.revision,
        signature_media_id: signatureId,
        signed_by_name: 'Pilot Customer',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'en',
        acknowledged: true,
      })
      .expect(200);

    const text = (await downloadPdf(englishOrderId)).toLowerCase();

    for (const expected of [
      'Check-in record',
      'Customer acknowledgement',
      'I confirm the vehicle condition',
      'Signed at',
    ]) {
      expect(text).toContain(lettersAndDigits(expected).toLowerCase());
    }
    for (const forbidden of ['Annahmeprotokoll', 'Kundenbestätigung', 'UTC']) {
      expect(text).not.toContain(lettersAndDigits(forbidden).toLowerCase());
    }
  });

  describe('when the customer is not present (AUT-3913)', () => {
    let absentOrderId: string;
    let url: string;
    const completion = {
      expected_revision: 1,
      reason: 'KEY_DROP',
      acknowledgement_version: 'check-in-customer-absent-v1',
      acknowledgement_locale: 'de',
    };
    const complete = (body: object, authorization = `Bearer ${authToken}`) =>
      request(app.getHttpServer())
        .post(`${url}/complete-without-customer`)
        .set('Authorization', authorization)
        .send(body);

    beforeAll(async () => {
      absentOrderId = (await createOrder('WO-AUT3913')).id;
      url = `/api/workshop/orders/${absentOrderId}/check-in`;
      await request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ id: '39130000-0000-4000-8000-000000000001' })
        .expect(201);
    });

    it('rejects a technician, another tenant and a missing or unknown reason', async () => {
      await complete(completion, techToken).expect(403);
      await complete(completion, `Bearer ${otherAuthToken}`).expect(404);
      await complete({ ...completion, reason: undefined }).expect(400);
      await complete({ ...completion, reason: 'NO_IDEA' }).expect(400);
      await complete({
        ...completion,
        acknowledgement_version: 'check-in-signature-v1',
      }).expect(400);
      await complete({ ...completion, expected_revision: 9 }).expect(409);
    });

    it('WHEN a user without employee and name completes THEN it is refused and the check-in stays a draft', async () => {
      const nameless = await createSiteMemberBearer(
        base,
        app.get<AuthService>(AuthService),
        tenantA,
        'SALES',
        siteId,
      );
      const res = await complete(completion, nameless).expect(422);
      expect(res.body.code).toBe('CHECK_IN_MEDIA_UPLOADER_REQUIRED');
      const row = await runWithTenantContext(tenantId, () =>
        base.workshopCheckIn.findFirstOrThrow({
          where: { tenant_id: tenantId, workshop_order_id: absentOrderId },
        }),
      );
      expect(row.status).toBe('DRAFT');
    });

    it('WHEN completed with "Schlüsseleinwurf" THEN person and time are stored and the PDF says so without a signature block', async () => {
      const res = await complete(completion).expect(200);
      expect(res.body).toMatchObject({
        status: 'COMPLETED',
        customer_absent_reason: 'KEY_DROP',
        recorded_by_name: 'Advisor',
        signed_by_name: null,
        signed_at: null,
        signature_media_id: null,
      });
      const row = await runWithTenantContext(tenantId, () =>
        base.workshopCheckIn.findFirstOrThrow({
          where: { tenant_id: tenantId, workshop_order_id: absentOrderId },
        }),
      );
      expect(row.completed_by_user_id).not.toBeNull();
      expect(row.completed_at).not.toBeNull();
      expect(row.acknowledgement_version).toBe('check-in-customer-absent-v1');

      const text = await downloadPdf(absentOrderId);
      for (const expected of [
        'Kunde nicht anwesend',
        'Grund: Schlüsseleinwurf',
        'Aufgenommen von: Advisor',
        'ohne den Kunden aufgenommen',
      ]) {
        expect(text.toLowerCase()).toContain(
          lettersAndDigits(expected).toLowerCase(),
        );
      }
      for (const forbidden of ['Kundenbestätigung', 'Name:']) {
        expect(text.toLowerCase()).not.toContain(
          lettersAndDigits(forbidden).toLowerCase(),
        );
      }
    });

    it('answers a repeat with the record and refuses any change afterwards', async () => {
      await complete(completion).expect(200);
      const other = await complete({ ...completion, reason: 'DRIVER' }).expect(
        409,
      );
      expect(other.body.code).toBe('CHECK_IN_CONFLICT');
      await request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ expected_revision: 2, items_left: 'Nachtrag' })
        .expect(409);
    });
  });

  describe('additions after completion (AUT-3916)', () => {
    let url: string;
    let addendaUrl: string;
    const addendumId = '39160000-0000-4000-8000-000000000001';
    const signedId = '39160000-0000-4000-8000-000000000002';

    const storedCheckIn = () =>
      runWithTenantContext(tenantId, () =>
        base.workshopCheckIn.findFirstOrThrow({
          where: { tenant_id: tenantId, workshop_order_id: orderId },
        }),
      );
    const add = (
      fields: Record<string, string>,
      authorization = `Bearer ${authToken}`,
    ) => {
      const req = request(app.getHttpServer())
        .post(addendaUrl)
        .set('Authorization', authorization);
      for (const [name, value] of Object.entries({
        acknowledgement_locale: 'de',
        ...fields,
      })) {
        void req.field(name, value);
      }
      return req;
    };

    beforeAll(() => {
      url = `/api/workshop/orders/${orderId}/check-in`;
      addendaUrl = `${url}/addenda`;
    });

    it('WHEN an addendum with damage and photo is added without the customer THEN it is stored with time and staff name and the original stays the same', async () => {
      const before = await storedCheckIn();
      expect(before.status).toBe('COMPLETED');

      const res = await add({
        id: addendumId,
        text: 'Delle am Heck entdeckt',
        zone_id: 'BOOT',
        damage_type: 'DENT',
      })
        .attach('photos', photoBytes, {
          filename: 'delle.png',
          contentType: 'image/png',
        })
        .expect(201);
      expect(res.body).toMatchObject({
        id: addendumId,
        text: 'Delle am Heck entdeckt',
        zone_id: 'BOOT',
        damage_type: 'DENT',
        created_by_name: 'Advisor',
        signed_by_name: null,
      });
      expect(res.body.photo_urls).toHaveLength(1);
      expect(Date.parse(res.body.created_at)).not.toBeNaN();

      const after = await storedCheckIn();
      expect(after.content_sha256).toBe(before.content_sha256);
      expect(after.snapshot_json).toEqual(before.snapshot_json);
      expect(after.revision).toBe(before.revision);
      expect(after.updatedAt).toEqual(before.updatedAt);

      const list = await request(app.getHttpServer())
        .get(addendaUrl)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(list.body.data).toHaveLength(1);
    });

    it('answers a repeat with the stored addendum, refuses other content under its id and offers no change', async () => {
      const same = {
        id: addendumId,
        text: 'Delle am Heck entdeckt',
        zone_id: 'BOOT',
        damage_type: 'DENT',
      };
      const png = { filename: 'delle.png', contentType: 'image/png' };
      await add(same).attach('photos', photoBytes, png).expect(200);
      const otherPhoto = Buffer.concat([photoBytes, Buffer.from([0])]);
      // Built one by one: supertest binds the server when a request is created.
      for (const changed of [
        () =>
          add({ ...same, text: 'Anders' }).attach('photos', photoBytes, png),
        () =>
          add({ ...same, damage_type: 'SCRATCH' }).attach(
            'photos',
            photoBytes,
            png,
          ),
        () => add(same),
        () => add(same).attach('photos', otherPhoto, png),
        () =>
          add(same)
            .attach('photos', photoBytes, png)
            .attach('photos', photoBytes, png),
      ]) {
        const res = await changed().expect(409);
        expect(res.body.code).toBe('CHECK_IN_ADDENDUM_CHANGED');
      }
      for (const method of ['patch', 'delete'] as const) {
        await request(app.getHttpServer())
          [method](`${addendaUrl}/${addendumId}`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(404);
      }
    });

    it('WHEN the customer signs THEN the PDF lists both addenda apart with time, name and signature state', async () => {
      await add({
        id: signedId,
        text: 'Zweiter Schluessel uebergeben',
        signed_by_name: 'Pilot Customer',
        acknowledgement_version: 'check-in-addendum-signature-v1',
      })
        .attach('signature', photoBytes, {
          filename: 'signature.png',
          contentType: 'image/png',
        })
        .expect(201);

      const text = (await downloadPdf(orderId)).toLowerCase();
      const stored = await request(app.getHttpServer())
        .get(addendaUrl)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const snapshot = (await storedCheckIn()).snapshot_json as unknown as {
        protocol: { time_zone: string };
      };
      const time = new Intl.DateTimeFormat('de-AT', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: snapshot.protocol.time_zone,
      });
      const headings = (stored.body.data as Array<{ created_at: string }>).map(
        (addendum, index) =>
          `Nachtrag ${index + 1} · ${time.format(new Date(addendum.created_at))} · Advisor`,
      );
      expect(headings).toHaveLength(2);
      // Apart from the signed record: the section follows the customer confirmation.
      expect(
        text.indexOf(lettersAndDigits('Nachträge').toLowerCase()),
      ).toBeGreaterThan(
        text.indexOf(lettersAndDigits('Kundenbestätigung').toLowerCase()),
      );
      for (const expected of [
        'Nachträge',
        ...headings,
        'Delle am Heck entdeckt',
        'Ohne Unterschrift des Kunden ergänzt',
        'Nachtrag 2',
        'Zweiter Schluessel uebergeben',
        'zur Kenntnis genommen',
      ]) {
        expect(text).toContain(lettersAndDigits(expected).toLowerCase());
      }
    });

    it('rejects an empty text and a half-given damage or signature', async () => {
      const id = '39160000-0000-4000-8000-000000000003';
      await add({ id, text: '' }).expect(400);
      const rejected: Record<string, string>[] = [
        { id, text: '   ' },
        { id, text: 'Delle', zone_id: 'BOOT' },
        { id, text: 'Delle', signed_by_name: 'Pilot Customer' },
      ];
      for (const fields of rejected) {
        const res = await add(fields).expect(422);
        expect(res.body.code).toBe('CHECK_IN_ADDENDUM_INVALID');
      }
    });

    it('returns 403 for a technician and 404 across tenants', async () => {
      const id = '39160000-0000-4000-8000-000000000004';
      await add({ id, text: 'Delle' }, techToken).expect(403);
      await request(app.getHttpServer())
        .get(addendaUrl)
        .set('Authorization', techToken)
        .expect(403);
      await add({ id, text: 'Delle' }, `Bearer ${otherAuthToken}`).expect(404);
      await request(app.getHttpServer())
        .get(addendaUrl)
        .set('Authorization', `Bearer ${otherAuthToken}`)
        .expect(404);
    });

    it('refuses an addendum on a draft check-in and on a cancelled order', async () => {
      const draftOrderId = (await createOrder('WO-AUT3916')).id;
      const draftUrl = `/api/workshop/orders/${draftOrderId}/check-in`;
      await request(app.getHttpServer())
        .post(draftUrl)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ id: '39160000-0000-4000-8000-000000000005' })
        .expect(201);
      addendaUrl = `${draftUrl}/addenda`;
      const id = '39160000-0000-4000-8000-000000000006';
      const draft = await add({ id, text: 'Delle' }).expect(409);
      expect(draft.body.code).toBe('CHECK_IN_ADDENDUM_NOT_COMPLETED');

      await prisma.workshopOrder.update({
        where: { id: draftOrderId, tenant_id: tenantId },
        data: { status: 'CANCELLED' },
      });
      const cancelled = await add({ id, text: 'Delle' }).expect(409);
      expect(cancelled.body.code).toBe('CHECK_IN_ADDENDUM_ORDER_CANCELLED');
    });
  });
});
