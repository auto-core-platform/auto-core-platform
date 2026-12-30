import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { Readable } from 'node:stream';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { NotificationOutboxService } from '../src/notifications/notification-outbox.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { tyreReceiptPdfKey } from '../src/tyre-storage/receipt/tyre-receipt.archive.js';
import { TyreReceiptRenderer } from '../src/tyre-storage/receipt/tyre-receipt.renderer.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { teardownTestApp } from './test-lifecycle.js';

const LEGAL_ENV = 'TYRE_STORAGE_RECEIPT_LEGAL_VERSION';

describe('Tyre storage receipt (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let authToken: string;
  let tenantId: string;
  let userId: string;
  let siteId: string;
  let customerId: string;
  let vehicleId: string;
  let rackId: string;
  let rack2Id: string;
  let previousBucket: string | undefined;
  const archive = createInMemoryPdfArchive('e2e-tyre-receipt');
  const storage = {
    ...archive,
    async getPdfStream(params: { key: string }) {
      const stored = archive.objectsByKey.get(params.key)?.[0];
      if (!stored) throw new Error('missing object');
      return {
        bucket: stored.bucket,
        key: stored.key,
        stream: Readable.from(stored.body),
        contentType: 'application/pdf',
        contentLength: stored.body.length,
      };
    },
  };

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${authToken}` });

  async function setFlag(enabled: boolean) {
    await tenantPrisma.tyreStorageSettings.upsert({
      where: { tenant_id: tenantId },
      create: { tenant_id: tenantId, tyre_storage_receipt_enabled: enabled },
      update: { tyre_storage_receipt_enabled: enabled },
    });
  }

  async function withRole<T>(role: 'TECH' | 'ADMIN', run: () => Promise<T>) {
    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenantId, user_id: userId },
      data: { role },
    });
    try {
      return await run();
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'ADMIN' },
      });
    }
  }

  async function checkedInSet(label: string, binLabel = 'a-3') {
    const created = await api()
      .post('/api/tyre-sets')
      .set(auth())
      .send({ customerId, vehicleId, label, season: 'WINTER' })
      .expect(201);
    const setId: string = created.body.id;
    await api()
      .post(`/api/tyre-sets/${setId}/check-in`)
      .set(auth())
      .send({
        locationId: rackId,
        binLabel,
        // The fixtures share a bin (AUT-4187).
        confirmOccupiedBin: true,
        odometer: 45210,
        note: 'Kratzer an Felge',
        wheels: (['FL', 'FR', 'RL', 'RR'] as const).map((position) => ({
          position,
          treadInnerMm: 6,
          treadMiddleMm: 4.5,
          treadOuterMm: 3.2,
          season: 'WINTER',
        })),
      })
      .expect(200);
    const event = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        tyre_set_id: setId,
        event_type: 'CHECK_IN',
      },
    });
    return { setId, eventId: event.id };
  }

  const receiptUrl = (setId: string, eventId: string) =>
    `/api/tyre-sets/${setId}/events/${eventId}/receipt`;

  const generate = (setId: string, eventId: string) =>
    api().post(receiptUrl(setId, eventId)).set(auth()).send({});

  const download = (setId: string, eventId: string) =>
    api()
      .get(receiptUrl(setId, eventId))
      .set(auth())
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  async function makePng(width = 200, height = 80) {
    return sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
  }

  let defaultPng: Buffer;

  /** Multipart signature upload like the tablet sends it. */
  function postSignature(
    setId: string,
    eventId: string,
    options: { png?: Buffer; extraFields?: Record<string, string> } = {},
  ) {
    const req = api()
      .post(`${receiptUrl(setId, eventId)}/signature`)
      .set(auth())
      .field('signerName', 'Erika Muster');
    for (const [key, value] of Object.entries(options.extraFields ?? {})) {
      req.field(key, value);
    }
    return req.attach('signature', options.png ?? defaultPng, {
      filename: 'signature.png',
      contentType: 'image/png',
    });
  }

  beforeAll(async () => {
    installTypst();
    defaultPng = await makePng();
    previousBucket = process.env.INVOICE_PDF_BUCKET;
    process.env.INVOICE_PDF_BUCKET = 'e2e-tyre-receipt';
    process.env[LEGAL_ENV] = 'tyre-storage-receipt-v1.0';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PdfStorage)
      .useValue(storage)
      .compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    prisma = app.get(PrismaService);
    const tenant = await createTestTenant(prisma, 'tyre-receipt');
    tenantId = tenant.tenantId;
    tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    userId = (
      await prisma.user.findUniqueOrThrow({
        where: { firebaseUid: tenant.firebaseUid },
        select: { id: true },
      })
    ).id;
    siteId = (
      await tenantPrisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
      })
    ).id;
    customerId = (
      await tenantPrisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Pilot',
          last_name: 'Customer',
          email: `receipt-${tenantId}@example.com`,
          type: 'PRIVATE',
          phone: '+43123456789',
        },
      })
    ).id;
    vehicleId = (
      await tenantPrisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'W-RCPT-1',
          vin: 'WVWZZZ1KZAW000001',
          inventory_role: 'CUSTOMER',
        },
      })
    ).id;
    rackId = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'RCPT-RACK',
          name: 'Receipt rack',
          type: 'customer_storage',
        },
      })
    ).id;
    rack2Id = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'RCPT-RACK-2',
          name: 'Receipt rack 2',
          type: 'customer_storage',
        },
      })
    ).id;
    await setFlag(true);
  });

  afterAll(async () => {
    delete process.env[LEGAL_ENV];
    if (previousBucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = previousBucket;
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  it('stores the Fach on CHECK_IN, MOVED and CHECK_OUT events', async () => {
    const { setId, eventId } = await checkedInSet('Bin label events');
    await api()
      .post(`/api/tyre-sets/${setId}/move`)
      .set(auth())
      .send({ locationId: rack2Id, binLabel: 'b-9' })
      .expect(200);
    await api()
      .post(`/api/tyre-sets/${setId}/check-out`)
      .set(auth())
      .send({})
      .expect(200);
    const events = await tenantPrisma.tyreSetEvent.findMany({
      where: { tenant_id: tenantId, tyre_set_id: setId },
      orderBy: { occurred_at: 'asc' },
    });
    expect(events.map((e) => [e.event_type, e.bin_label])).toEqual([
      ['CHECK_IN', 'A-3'],
      ['MOVED', 'B-9'],
      ['CHECK_OUT', 'B-9'],
    ]);
    expect(events[0].id).toBe(eventId);
  });

  it('stores the Fach on a CHECK_IN written by the one-step create and prints it', async () => {
    const created = await api()
      .post('/api/tyre-sets')
      .set(auth())
      .send({
        customerId,
        vehicleId,
        locationId: rackId,
        binLabel: 'c-4',
        label: 'Create with Fach',
        conditionNotes: 'Kratzer links',
        season: 'WINTER',
      })
      .expect(201);
    const event = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        tyre_set_id: created.body.id,
        event_type: 'CHECK_IN',
      },
    });
    expect(event.bin_label).toBe('C-4');
    const renderer = app.get(TyreReceiptRenderer);
    const spy = jest.spyOn(renderer, 'render');
    try {
      await generate(created.body.id, event.id).expect(200);
      expect(spy.mock.calls[0][1].storage).toBe('RCPT-RACK · C-4');
      expect(spy.mock.calls[0][1].conditionNotes).toBe('Kratzer links');
    } finally {
      spy.mockRestore();
    }
  });

  it('names a business customer as company with contact person on the receipt (AUT-4177)', async () => {
    const company = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'COMPANY',
        company_name: 'Leitner Bau GmbH',
        first_name: 'Karin',
        last_name: 'Leitner',
      },
    });
    const created = await api()
      .post('/api/tyre-sets')
      .set(auth())
      .send({
        customerId: company.id,
        locationId: rackId,
        label: 'Company receipt',
        season: 'WINTER',
      })
      .expect(201);
    const event = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        tyre_set_id: created.body.id,
        event_type: 'CHECK_IN',
      },
    });
    const spy = jest.spyOn(app.get(TyreReceiptRenderer), 'render');
    try {
      await generate(created.body.id, event.id).expect(200);
      expect(spy.mock.calls[0][1].customerName).toBe(
        'Leitner Bau GmbH (Karin Leitner)',
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('generates a frozen PDF for a CHECK_IN and reprints the identical bytes', async () => {
    const { setId, eventId } = await checkedInSet('Frozen receipt');
    const first = await generate(setId, eventId).expect(200);
    expect(first.body).toMatchObject({
      eventId,
      status: 'READY',
      legalVersion: 'tyre-storage-receipt-v1.0',
      signed: false,
    });
    expect(first.body.sha256).toMatch(/^[0-9a-f]{64}$/);

    const stored = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(stored.receipt_legal_version).toBe('tyre-storage-receipt-v1.0');
    expect(stored.receipt_pdf_sha256).toBe(first.body.sha256);

    const again = await generate(setId, eventId).expect(200);
    expect(again.body.sha256).toBe(first.body.sha256);

    const pdf = await download(setId, eventId).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('keeps one archive and one sha256 for parallel generates', async () => {
    const { setId, eventId } = await checkedInSet('Parallel receipt');
    const [a, b] = await Promise.all([
      generate(setId, eventId),
      generate(setId, eventId),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.sha256).toBe(b.body.sha256);
    const keys = [...archive.objectsByKey.keys()].filter((key) =>
      key.includes(`/${eventId}/receipt-`),
    );
    expect(keys).toHaveLength(1);
    const objects = archive.objectsByKey.get(keys[0])!;
    expect(objects).toHaveLength(1);
    const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(row.receipt_pdf_storage_key).toBe(keys[0]);
    expect(row.receipt_pdf_sha256).toBe(objects[0].sha256);
    expect(a.body.sha256).toBe(objects[0].sha256);
  });

  it('reprints the same bytes after the set moved to another Fach', async () => {
    const { setId, eventId } = await checkedInSet('Moved after receipt');
    const first = await generate(setId, eventId).expect(200);
    const before = await download(setId, eventId).expect(200);
    await api()
      .post(`/api/tyre-sets/${setId}/move`)
      .set(auth())
      .send({ locationId: rack2Id, binLabel: 'z-1', confirmOccupiedBin: true })
      .expect(200);
    const after = await download(setId, eventId).expect(200);
    expect((after.body as Buffer).equals(before.body as Buffer)).toBe(true);
    const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(row.bin_label).toBe('A-3');
    expect(row.receipt_pdf_sha256).toBe(first.body.sha256);
  });

  it('accepts a signature before generate and refuses it after the freeze', async () => {
    const { setId, eventId } = await checkedInSet('Signed receipt');
    const signature = await postSignature(setId, eventId).expect(200);
    expect(signature.body.acknowledgementVersion).toBe(
      'tyre-storage-receipt-ack-v1.0',
    );
    const generated = await generate(setId, eventId).expect(200);
    expect(generated.body.signed).toBe(true);

    const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(row).toMatchObject({
      signed_by_name: 'Erika Muster',
      acknowledgement_version: 'tyre-storage-receipt-ack-v1.0',
    });
    expect(row.acknowledgement_text).toContain('Text v1.0');
    const stored = archive.objectsByKey.get(row.signature_storage_key!)![0];
    expect(stored.body.subarray(1, 4).toString()).toBe('PNG');

    const late = await postSignature(setId, eventId).expect(409);
    expect(late.body.code).toBe('TYRE_RECEIPT_FROZEN');
  });

  it('stores a signature PNG larger than 100 KB', async () => {
    const { setId, eventId } = await checkedInSet('Large signature');
    const noise = await sharp(
      Buffer.from(
        Array.from({ length: 400 * 300 * 3 }, () =>
          Math.floor(Math.random() * 256),
        ),
      ),
      { raw: { width: 400, height: 300, channels: 3 } },
    )
      .png()
      .toBuffer();
    expect(noise.length).toBeGreaterThan(100 * 1024);
    expect(noise.length).toBeLessThan(1024 * 1024);
    await postSignature(setId, eventId, { png: noise }).expect(200);
    const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(row.signature_storage_key).not.toBeNull();
  });

  it('rejects a whitespace-only signer name', async () => {
    const { setId, eventId } = await checkedInSet('Blank signer');
    await api()
      .post(`${receiptUrl(setId, eventId)}/signature`)
      .set(auth())
      .field('signerName', '   ')
      .attach('signature', defaultPng, {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(400);
    const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(row.signature_storage_key).toBeNull();
  });

  it('rejects a signature that is not a PNG', async () => {
    const { setId, eventId } = await checkedInSet('Bad signature');
    const res = await postSignature(setId, eventId, {
      png: Buffer.from('not a png'),
    }).expect(422);
    expect(res.body.code).toBe('TYRE_RECEIPT_SIGNATURE_INVALID');
  });

  it('answers 404 while the flag is off and 409 while the legal bundle is unset', async () => {
    const { setId, eventId } = await checkedInSet('Gated receipt');
    await setFlag(false);
    try {
      await generate(setId, eventId).expect(404);
      await download(setId, eventId).expect(404);
    } finally {
      await setFlag(true);
    }
    for (const value of [undefined, '']) {
      if (value === undefined) delete process.env[LEGAL_ENV];
      else process.env[LEGAL_ENV] = value;
      try {
        const res = await generate(setId, eventId).expect(409);
        expect(res.body.code).toBe('TYRE_RECEIPT_LEGAL_TEXT_MISSING');
        expect(res.body.message).toMatch(/Rechtstext/);
        expect(JSON.stringify(res.body)).not.toMatch(
          /TYRE_STORAGE_RECEIPT_LEGAL_VERSION|process\.env|\//,
        );
        const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
          where: { id: eventId },
        });
        expect(row.receipt_pdf_sha256).toBeNull();
      } finally {
        process.env[LEGAL_ENV] = 'tyre-storage-receipt-v1.0';
      }
    }
  });

  it('answers 404, never 409, for an unknown event id while the legal bundle is unset', async () => {
    const { setId } = await checkedInSet('Unknown event');
    const unknown = '00000000-0000-4000-8000-000000000000';
    delete process.env[LEGAL_ENV];
    try {
      await generate(setId, unknown).expect(404);
      await postSignature(setId, unknown).expect(404);
    } finally {
      process.env[LEGAL_ENV] = 'tyre-storage-receipt-v1.0';
    }
  });

  it.each([
    ['generate', 403],
    ['addSignature', 403],
    ['download', 403],
  ] as const)(
    'TECH %s answers %s',
    async (
      action: 'generate' | 'addSignature' | 'download',
      status: number,
    ) => {
      const { setId, eventId } = await checkedInSet(`Tech ${action}`);
      await generate(setId, eventId).expect(200);
      await withRole('TECH', async () => {
        if (action === 'generate') {
          await generate(setId, eventId).expect(status);
        } else if (action === 'addSignature') {
          await postSignature(setId, eventId).expect(status);
        } else {
          await download(setId, eventId).expect(status);
        }
      });
    },
  );

  it('has no receipt for a CHECK_OUT event', async () => {
    const { setId } = await checkedInSet('No receipt on checkout');
    await api()
      .post(`/api/tyre-sets/${setId}/check-out`)
      .set(auth())
      .send({})
      .expect(200);
    const checkOut = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { tyre_set_id: setId, event_type: 'CHECK_OUT' },
    });
    await generate(setId, checkOut.id).expect(404);
  });

  it('rejects stroke data and persists nothing', async () => {
    const { setId, eventId } = await checkedInSet('Stroke data');
    const objectsBefore = archive.objectsByKey.size;
    await postSignature(setId, eventId, {
      extraFields: {
        strokes: JSON.stringify([[{ x: 1, y: 2, t: 3, pressure: 0.4 }]]),
      },
    }).expect(400);
    const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(row.signature_storage_key).toBeNull();
    expect(row.signed_by_name).toBeNull();
    expect(archive.objectsByKey.size).toBe(objectsBefore);
  });

  it('sends no email or outbound message for signature and generate', async () => {
    const outbox = app.get(NotificationOutboxService);
    const spies = [
      jest.spyOn(outbox, 'enqueueInTx'),
      jest.spyOn(outbox, 'enqueueInternalManyInTx'),
    ];
    try {
      const { setId, eventId } = await checkedInSet('No outbound message');
      spies.forEach((spy) => spy.mockClear());
      await postSignature(setId, eventId).expect(200);
      await generate(setId, eventId).expect(200);
      spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it('renders the event Fach and not the set current Fach when generated after a move', async () => {
    const { setId, eventId } = await checkedInSet('Generate after move');
    await api()
      .post(`/api/tyre-sets/${setId}/move`)
      .set(auth())
      .send({ locationId: rack2Id, binLabel: 'z-1', confirmOccupiedBin: true })
      .expect(200);
    const renderer = app.get(TyreReceiptRenderer);
    const spy = jest.spyOn(renderer, 'render');
    try {
      await generate(setId, eventId).expect(200);
      const data = spy.mock.calls[0][1];
      expect(data.storage).toBe('RCPT-RACK · A-3');
      expect(data.wheels).toHaveLength(4);
      expect(data.wheels[0].lowestTreadMm).toBe(3.2);
    } finally {
      spy.mockRestore();
    }
  });

  it('never embeds a stale unsigned PDF when the earlier freeze did not happen', async () => {
    const { setId, eventId } = await checkedInSet('Orphan unsigned PDF');
    // An unsigned object exists, but the event row was never frozen.
    await archive.publishImmutableObject({
      key: tyreReceiptPdfKey(tenantId, eventId, null),
      body: Buffer.from('%PDF-orphan-unsigned'),
      customMetadata: {
        tenant_id: tenantId,
        tyre_set_event_id: eventId,
        document_kind: 'TYRE_RECEIPT',
      },
    });
    await postSignature(setId, eventId).expect(200);
    const generated = await generate(setId, eventId).expect(200);
    expect(generated.body.signed).toBe(true);
    const row = await tenantPrisma.tyreSetEvent.findFirstOrThrow({
      where: { id: eventId },
    });
    expect(row.receipt_pdf_storage_key).not.toBe(
      tyreReceiptPdfKey(tenantId, eventId, null),
    );
    const stored = archive.objectsByKey.get(row.receipt_pdf_storage_key!)![0];
    expect(stored.body.toString()).not.toContain('orphan-unsigned');
    expect(stored.sha256).toBe(row.receipt_pdf_sha256);
  });

  it('shows the Fach only for the IN_STORAGE set in the global search', async () => {
    const old = await checkedInSet('Altbelegung', 'q-7');
    await api()
      .post(`/api/tyre-sets/${old.setId}/check-out`)
      .set(auth())
      .send({})
      .expect(200);
    const fresh = await checkedInSet('Neubelegung', 'q-7');
    const subtitleOf = async (q: string, id: string) => {
      const res = await api()
        .get('/api/search')
        .query({ q })
        .set(auth())
        .expect(200);
      const group = res.body.groups.find(
        (g: { type: string }) => g.type === 'tyre_set',
      );
      return group.results.find((r: { id: string }) => r.id === id)
        ?.subtitle as string | undefined;
    };
    expect(await subtitleOf('Neubelegung', fresh.setId)).toContain('Q-7');
    const oldSubtitle = await subtitleOf('Altbelegung', old.setId);
    expect(oldSubtitle).toBeDefined();
    expect(oldSubtitle).not.toContain('Q-7');
  });
});
