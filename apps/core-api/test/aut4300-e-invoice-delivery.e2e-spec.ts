import { Logger } from '@nestjs/common';
/**
 * AUT-4300 (ADR-0054 §3, §7): download and e-mail delivery of archived e-invoices only, with a real
 * AUT-4298 hybrid. Real Typst, pikepdf and KoSIT; GCS and the e-mail transport are fakes.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { E_INVOICE_RELEASE_GATES } from '../src/e-invoice/e-invoice-release-gates.js';
import { EInvoicePublicationService } from '../src/e-invoice/e-invoice-publication.service.js';
import { EInvoiceValidator } from '../src/e-invoice/e-invoice-validator.js';
import { einvoiceProfiles } from '../src/finance/einvoice/einvoice-profile.registry.js';
import type { EInvoiceProfile } from '../src/finance/einvoice/einvoice-profile.registry.js';
import { validateEInvoiceCandidate } from '../src/finance/einvoice/einvoice-validator.client.js';
import { EmailProviderError } from '../src/notifications/email/email-provider.js';
import { FakeEmailProvider } from '../src/notifications/email/fake-email-provider.js';
import { createHybridDocuments } from './helpers/e-invoice-hybrid-documents.js';
import { createVehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { createFakeGcs } from './support/fake-gcs.js';
import { installPdfPackager } from './support/hybrid-tools.js';
import {
  startValidator,
  type ValidatorProcess,
} from './support/kosit-validator.js';
import { teardownTestApp } from './test-lifecycle.js';
import { createMemberBearer } from './tenant-test-utils.js';

const PROFILE = 'ZUGFERD_EN16931';
/** The profile is valid from 2027-01-04, so the clock of this file starts after that day. */
const ISSUE_INSTANT = new Date('2027-01-11T09:00:00Z');
const RELEASE = 'release-aut4300';

let validatorUrl = '';

class LocalValidator extends EInvoiceValidator {
  protected request(_url: string, profile: EInvoiceProfile, xml: Buffer) {
    return validateEInvoiceCandidate(
      {
        serviceUrl: validatorUrl,
        fetchIdToken: async () => 'test-token',
        deadlineMs: 60_000,
      },
      profile,
      xml,
    );
  }
}

const gcs = createFakeGcs();
const storage = new PdfStorage();
Object.assign(storage, { storage: gcs });

const ENV_NAMES = [
  'E_INVOICE_VALIDATOR_URL',
  'E_INVOICE_RELEASE_ID',
  'SECRET_ENCRYPTION_KEY',
  'INVOICE_PDF_BUCKET',
  'PDF_PACKAGER_PYTHON',
  'INVOICE_BRANDING_WRITER_ENABLED',
  'NOTIFICATION_EMAIL_MODE',
  'NOTIFICATION_EMAIL_FROM_ADDRESS',
] as const;
const env = ENV_NAMES.map((name) => [name, process.env[name]] as const);

type Parent = 'invoices' | 'credit-notes';

describe('E-invoice download and delivery (AUT-4300)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let service: ValidatorProcess;
  let documents: Awaited<ReturnType<typeof createHybridDocuments>>;
  let mail: FakeEmailProvider;
  const bearers: Record<string, string> = {};

  beforeAll(async () => {
    jest.useFakeTimers({
      now: ISSUE_INSTANT,
      advanceTimers: true,
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    installPdfPackager();
    service = await startValidator();
    validatorUrl = service.url;
    process.env.E_INVOICE_VALIDATOR_URL = 'http://validator.test';
    process.env.E_INVOICE_RELEASE_ID = RELEASE;
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.INVOICE_PDF_BUCKET = 'archive.test';
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'belege@example.com';
    // The sweeps under test are started by hand; the in-process cron must not race them.
    jest
      .spyOn(EInvoicePublicationService.prototype, 'publishPending')
      .mockResolvedValue();
    suite = await createVehicleStockSuite({
      configureModule: (builder) =>
        builder
          .overrideProvider(EInvoiceValidator)
          .useValue(new LocalValidator())
          .overrideProvider(PdfStorage)
          .useValue(storage),
    });
    documents = await createHybridDocuments(suite, PROFILE, removeDocuments);
    mail = suite.app.get(FakeEmailProvider);
    const auth = suite.app.get(AuthService);
    const tenant = { tenantId: suite.tenantId } as Parameters<
      typeof createMemberBearer
    >[2];
    for (const role of ['SALES', 'TECH', 'ACCOUNTING'] as const) {
      bearers[role] = await createMemberBearer(
        suite.prisma,
        auth,
        tenant,
        role,
      );
    }
    await grantMainSite('accounting');
    await grantMainSite('tech');
    await grantMainSite('sales');
  }, 300_000);

  beforeEach(async () => {
    await removeDocuments();
    await suite.prisma.eInvoiceReleaseEvidence.deleteMany();
    await suite.prisma.eInvoiceChannelApproval.deleteMany();
    await suite.prisma.legalEntityEInvoiceApproval.deleteMany();
    await suite.prisma.legalEntityEInvoiceSetting.updateMany({
      data: { enabled: true },
    });
    await suite.prisma.eInvoiceRecipientRequirement.updateMany({
      data: { required_profile: PROFILE },
    });
    await approveRelease();
    gcs.objects.clear();
    gcs.fail = undefined;
    mail.reset();
    await documents.resetMasterData();
  });

  afterAll(async () => {
    service?.stop();
    await removeDocuments();
    await teardownTestApp(suite.app, suite.prisma);
    jest.restoreAllMocks();
    jest.useRealTimers();
    for (const [name, value] of env) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  async function grantMainSite(slug: string) {
    const user = await suite.prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-${slug}-${suite.tenantId}` },
    });
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, code: 'MAIN' },
    });
    await suite.prisma.siteMembership.create({
      data: { tenant_id: suite.tenantId, user_id: user.id, site_id: site.id },
    });
    await suite.prisma.user.update({
      where: { id: user.id },
      data: { active_site_id: site.id },
    });
  }

  async function approveRelease() {
    const owned = {
      tenant_id: suite.tenantId,
      legal_entity_id: suite.legalEntityId,
      release_id: RELEASE,
      evidence_reference: 'test',
      approved_by: 'test',
      approved_at: new Date(),
    };
    const bundle = einvoiceProfiles.find(
      (profile) => profile.profileCode === PROFILE,
    )!.bundleSha256;
    await suite.prisma.eInvoiceReleaseEvidence.createMany({
      data: E_INVOICE_RELEASE_GATES.map((gate) => ({
        ...owned,
        gate,
        bundle_sha256: gate === 'G2_BUNDLE' ? bundle : '',
      })),
    });
    await suite.prisma.eInvoiceChannelApproval.create({
      data: { ...owned, profile_code: PROFILE, channel: 'EMAIL' },
    });
  }

  const nothingToArrange = async () => undefined;

  /** The seller's classification approval, valid up to and including `validUntil`. */
  async function approveSeller(validUntil: string) {
    await suite.prisma.legalEntityEInvoiceApproval.create({
      data: {
        tenant_id: suite.tenantId,
        legal_entity_id: suite.legalEntityId,
        version: 1,
        classification: 'MANDATORY_EN16931',
        valid_from: new Date('2027-01-01'),
        valid_until: new Date(validUntil),
        evidence_reference: 'test',
        approved_by: 'test',
      },
    });
  }

  async function removeDocuments() {
    const { prisma } = suite;
    await prisma.eInvoiceDispatch.deleteMany();
    await prisma.eInvoiceArtifact.deleteMany();
    await prisma.eInvoiceValidation.deleteMany();
    await prisma.eInvoiceStage.deleteMany();
    await prisma.eInvoiceDocument.deleteMany();
  }

  /** One worker pass, `minutes` later than now so that a backoff does not delay the test. */
  async function sweep(minutes = 0) {
    await suite.app
      .get(RequestContextService)
      .runAsWorker(
        suite.tenantId,
        () =>
          suite.app
            .get(EInvoicePublicationService)
            .publishTenant(
              suite.tenantId,
              new Date(Date.now() + minutes * 60_000),
            ),
        { workerId: 'e-invoice-publication' },
      );
  }

  const bearer = () => `Bearer ${suite.authToken}`;

  const get = (path: string, auth = bearer()) =>
    request(suite.app.getHttpServer())
      .get(`/api/${path}`)
      .set('Authorization', auth)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  const json = (body: unknown) => JSON.parse(String(body)) as never;

  async function issued(kind: 'invoice' | 'credit note') {
    const { parent } = await documents.issued(kind);
    const id =
      'invoice_id' in parent ? parent.invoice_id : parent.credit_note_id;
    const path: Parent = 'invoice_id' in parent ? 'invoices' : 'credit-notes';
    const document = await suite.prisma.eInvoiceDocument.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, ...parent },
    });
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { tenant_id: suite.tenantId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      path: `${path}/${id}/e-invoice`,
      pdfPath: `${path}/${id}/pdf`,
      document,
      customerId: invoice.customer_id,
    };
  }

  type Issued = Awaited<ReturnType<typeof issued>>;

  /** Both passes of a ZUGFeRD publication: XML and hybrid request, then the hybrid. */
  async function published(kind: 'invoice' | 'credit note' = 'invoice') {
    const doc = await issued(kind);
    await sweep();
    await sweep();
    return doc;
  }

  const send = (doc: Issued, key: string = randomUUID(), auth = bearer()) =>
    request(suite.app.getHttpServer())
      .post(`/api/${doc.path}/deliveries`)
      .set('Authorization', auth)
      .set('Idempotency-Key', key)
      .send({ channel: 'EMAIL', recipient_customer_id: doc.customerId });

  const emailRows = (doc: Issued) =>
    suite.prisma.eInvoiceDispatch.findMany({
      where: { document_id: doc.document.id, operation: 'EMAIL' },
      orderBy: { createdAt: 'asc' },
    });

  const financials = (doc: Issued) =>
    doc.document.invoice_id
      ? suite.prisma.invoice.findFirstOrThrow({
          where: { id: doc.document.invoice_id },
        })
      : suite.prisma.creditNote.findFirstOrThrow({
          where: { id: doc.document.credit_note_id! },
        });

  const archived = (doc: Issued, name: string) =>
    gcs.find(`${doc.document.id}/${name}`)!.body;

  it.each(['invoice', 'credit note'] as const)(
    'downloads and e-mails the verified archive generations of a %s, also through the legal PDF route',
    async (kind) => {
      const doc = await published(kind);

      const status = json((await get(doc.path).expect(200)).body);
      expect(status).toMatchObject({
        structured: true,
        publication: 'READY',
        kinds: ['HYBRID', 'XML'],
        delivery_blocker: null,
      });
      const xml = await get(`${doc.path}/artifacts/xml`)
        .expect(200)
        .expect('Content-Type', /application\/xml/)
        .expect('Cache-Control', 'private, no-store');
      expect(xml.body).toEqual(archived(doc, 'factur-x.xml'));
      const hybrid = await get(`${doc.path}/artifacts/hybrid`).expect(200);
      expect(hybrid.body).toEqual(archived(doc, 'hybrid.pdf'));
      expect((await get(doc.pdfPath).expect(200)).body).toEqual(
        archived(doc, 'hybrid.pdf'),
      );

      await send(doc).expect(202);
      await sweep();

      expect((await emailRows(doc)).map((row) => row.state)).toEqual(['SENT']);
      expect(mail.sent).toHaveLength(1);
      expect(mail.sent[0].message.attachments).toMatchObject([
        { contentType: 'application/pdf' },
      ]);
      expect(mail.sent[0].message.attachments![0].content).toEqual(
        archived(doc, 'hybrid.pdf'),
      );
    },
    180_000,
  );

  it('EI14: a real hybrid whose upload fails is delivered only after the pair verifies, with the XML generation unchanged', async () => {
    const doc = await issued('invoice');
    gcs.fail = (step, key) => {
      if (step === 'save' && key.endsWith('hybrid.pdf')) {
        throw new Error('socket hang up');
      }
    };
    await sweep();
    await sweep();
    const xmlGeneration = gcs.find(
      `${doc.document.id}/factur-x.xml`,
    )!.generation;

    await send(doc).expect(409);
    await get(`${doc.path}/artifacts/xml`).expect(409);
    await get(doc.pdfPath).expect(409);
    expect(mail.sent).toHaveLength(0);

    gcs.fail = undefined;
    await sweep(60);
    await send(doc).expect(202);
    await sweep(60);

    expect(gcs.find(`${doc.document.id}/factur-x.xml`)!.generation).toBe(
      xmlGeneration,
    );
    expect(mail.sent[0].message.attachments![0].content).toEqual(
      archived(doc, 'hybrid.pdf'),
    );
  }, 180_000);

  it('keeps the invoice unchanged when sending fails and sends the same bytes on the retry', async () => {
    const doc = await published();
    const before = await financials(doc);
    mail.failNext(new EmailProviderError('transient', 'HTTP_503', 'busy'));

    await send(doc).expect(202);
    await sweep();
    expect(await emailRows(doc)).toMatchObject([
      { state: 'RETRYABLE', error_code: 'HTTP_503', attempt: 1 },
    ]);
    expect(await financials(doc)).toEqual(before);
    await sweep(10);

    expect(await emailRows(doc)).toMatchObject([{ state: 'SENT', attempt: 2 }]);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].message.attachments![0].content).toEqual(
      archived(doc, 'hybrid.pdf'),
    );
    expect(await financials(doc)).toEqual(before);
  }, 180_000);

  it('raises the mail failure alert signal when a dispatch fails for good (AUT-4264)', async () => {
    const doc = await published();
    const error = jest.spyOn(Logger.prototype, 'error');
    mail.failNext(new EmailProviderError('permanent', 'BAD_REQUEST', 'no'));

    await send(doc).expect(202);
    await sweep();

    expect(await emailRows(doc)).toMatchObject([{ state: 'FAILED' }]);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(
        '"type":"mail_delivery_failed","source":"e_invoice"',
      ),
    );
    error.mockRestore();
  }, 180_000);

  it('holds a send with an unknown outcome for review and never repeats it', async () => {
    const doc = await published();
    mail.failNext(new EmailProviderError('transient', 'TIMEOUT', 'late'));

    await send(doc).expect(202);
    await sweep();
    await sweep(600);

    expect(await emailRows(doc)).toMatchObject([
      { state: 'REVIEW', error_code: 'OUTCOME_UNKNOWN', attempt: 1 },
    ]);
    expect(mail.sent).toHaveLength(0);
  }, 180_000);

  it('raises the mail failure alert signal when a send needs review (AUT-4264)', async () => {
    const doc = await published();
    const error = jest.spyOn(Logger.prototype, 'error');
    mail.failNext(new EmailProviderError('transient', 'TIMEOUT', 'late'));

    await send(doc).expect(202);
    await sweep();

    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('"code":"OUTCOME_UNKNOWN"'),
    );
    error.mockRestore();
  }, 180_000);

  it('returns the first delivery for a repeated key, refuses a changed one and audits a new send', async () => {
    const doc = await published();
    const key = randomUUID();

    const first = await send(doc, key).expect(202);
    const second = await send(doc, key).expect(202);
    expect(second.body.id).toBe(first.body.id);
    await send({ ...doc, customerId: randomUUID() }, key).expect(409);
    await send({ ...doc, customerId: randomUUID() }).expect(422);
    await send(doc).expect(202);
    await sweep();

    expect(await emailRows(doc)).toHaveLength(2);
    expect(mail.sent).toHaveLength(2);
    expect(
      await suite.prisma.auditLog.count({
        where: {
          entity_type: 'Invoice',
          entity_id: doc.document.invoice_id!,
          after: { path: ['event'], equals: 'E_INVOICE_DELIVERY_REQUESTED' },
        },
      }),
    ).toBe(2);
  }, 180_000);

  it.each([
    [
      'the channel approval is missing',
      'CHANNEL_APPROVAL_MISSING',
      () => suite.prisma.eInvoiceChannelApproval.deleteMany(),
      nothingToArrange,
    ],
    [
      'a release gate is missing',
      'RELEASE_EVIDENCE_MISSING',
      () =>
        suite.prisma.eInvoiceReleaseEvidence.deleteMany({
          where: { gate: 'G3_ACCEPTANCE' },
        }),
      nothingToArrange,
    ],
    [
      'the evidence belongs to another release',
      'RELEASE_EVIDENCE_MISSING',
      () =>
        suite.prisma.eInvoiceReleaseEvidence.updateMany({
          data: { release_id: 'older' },
        }),
      nothingToArrange,
    ],
    [
      'the seller approval ran out after the request',
      'APPROVAL_EXPIRED',
      // The day before ISSUE_INSTANT, on which this file's clock stands.
      () =>
        suite.prisma.legalEntityEInvoiceApproval.updateMany({
          data: { valid_until: new Date('2027-01-10') },
        }),
      () => approveSeller('2027-01-11'),
    ],
    [
      'the profile was deactivated',
      'PROFILE_INACTIVE',
      () =>
        suite.prisma.legalEntityEInvoiceSetting.updateMany({
          data: { enabled: false },
        }),
      nothingToArrange,
    ],
    [
      'the recipient now requires another profile',
      'RECIPIENT_PROFILE_CHANGED',
      () =>
        suite.prisma.eInvoiceRecipientRequirement.updateMany({
          data: { required_profile: 'XRECHNUNG_CII_3_0' },
        }),
      nothingToArrange,
    ],
  ])(
    'blocks the delivery and holds a queued one when %s',
    async (_name, blocker, remove, arrange: () => Promise<unknown>) => {
      const doc = await published();
      await arrange();
      await send(doc).expect(202);
      await remove();

      await sweep();
      await send(doc).expect(409);

      expect(await emailRows(doc)).toMatchObject([
        { state: 'HELD', error_code: blocker },
      ]);
      expect(mail.sent).toHaveLength(0);
      expect(json((await get(doc.path).expect(200)).body)).toMatchObject({
        delivery_blocker: blocker,
      });
      // The archived document stays downloadable.
      await get(`${doc.path}/artifacts/hybrid`).expect(200);
    },
    180_000,
  );

  it('EI16: another tenant and a member without the site get no artifact, metadata or delivery', async () => {
    const doc = await published();
    const key = randomUUID();
    await send(doc, key).expect(202);
    await suite.prisma.siteMembership.deleteMany({
      where: { user: { firebaseUid: `e2e-sales-${suite.tenantId}` } },
    });

    for (const auth of [`Bearer ${suite.otherAuthToken}`, bearers.SALES]) {
      for (const path of [
        doc.path,
        `${doc.path}/artifacts/xml`,
        `${doc.path}/artifacts/hybrid`,
        doc.pdfPath,
      ]) {
        const res = await get(path, auth);
        expect([403, 404]).toContain(res.status);
        expect(String(res.body)).not.toContain(PROFILE);
      }
      // A replay of an accepted key and a new request are refused alike.
      for (const replayKey of [key, randomUUID()]) {
        const res = await send(doc, replayKey, auth);
        expect([403, 404]).toContain(res.status);
      }
    }
    expect(await emailRows(doc)).toHaveLength(1);
    await grantMainSite('sales');
  }, 180_000);

  it('holds a queued delivery when the requester lost the site before dispatch', async () => {
    const doc = await published();
    await send(doc, randomUUID(), bearers.SALES).expect(202);
    await suite.prisma.siteMembership.deleteMany({
      where: { user: { firebaseUid: `e2e-sales-${suite.tenantId}` } },
    });

    await sweep();

    expect(await emailRows(doc)).toMatchObject([
      { state: 'HELD', error_code: 'REQUESTER_NOT_AUTHORIZED' },
    ]);
    expect(mail.sent).toHaveLength(0);
    await grantMainSite('sales');
  }, 180_000);

  it.each([
    ['TECH', 'invoice', 403, 403],
    ['ACCOUNTING', 'invoice', 200, 202],
    ['SALES', 'credit note', 200, 403],
    ['TECH', 'credit note', 403, 403],
    ['ACCOUNTING', 'credit note', 200, 202],
  ] as const)(
    'role matrix: %s on a %s reads with %i and sends with %i',
    async (role, kind, read, sent) => {
      const doc = await published(kind);

      await get(doc.path, bearers[role]).expect(read);
      await get(`${doc.path}/artifacts/xml`, bearers[role]).expect(read);
      await send(doc, randomUUID(), bearers[role]).expect(sent);
    },
    180_000,
  );

  it('answers an ordinary invoice as not structured', async () => {
    const doc = await published();
    await removeDocuments();

    expect(json((await get(doc.path).expect(200)).body)).toEqual({
      structured: false,
    });
    await get(`${doc.path}/artifacts/xml`).expect(404);
    await send(doc).expect(404);
  }, 180_000);
});
