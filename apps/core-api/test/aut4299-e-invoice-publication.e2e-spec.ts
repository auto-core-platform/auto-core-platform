/**
 * AUT-4299 (ADR-0054 §7): create-only publication of staged e-invoice artifacts and verified staging
 * cleanup, against a real database. Only the GCS client is replaced, so the precondition, metadata
 * and read-back logic of PdfStorage runs as in production.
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
import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { EInvoicePublicationService } from '../src/e-invoice/e-invoice-publication.service.js';
import { sealEInvoiceStage } from '../src/e-invoice/e-invoice-stage.js';
import { createVehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

type StoredObject = {
  body: Buffer;
  generation: string;
  metadata: Record<string, string>;
};

/** The parts of the GCS client that PdfStorage uses, including `ifGenerationMatch: 0`. */
class FakeGcs {
  objects = new Map<string, StoredObject>();
  private generations = 0;
  /** Called before a save or download of `key`; throwing simulates a lost or failed request. */
  fail: ((step: 'save' | 'download', key: string) => void) | undefined;

  put(key: string, body: Buffer, metadata: Record<string, string> = {}) {
    this.generations += 1;
    this.objects.set(key, {
      body,
      metadata,
      generation: String(this.generations),
    });
  }

  find(suffix: string): StoredObject | undefined {
    return [...this.objects].find(([key]) => key.endsWith(suffix))?.[1];
  }

  bucket() {
    return {
      file: (key: string, options?: { generation?: string }) => {
        const read = () => {
          const stored = this.objects.get(key);
          if (
            !stored ||
            (options?.generation && options.generation !== stored.generation)
          ) {
            throw Object.assign(new Error('not found'), { code: 404 });
          }
          return stored;
        };
        return {
          save: async (
            body: Buffer,
            params: { metadata: { metadata: Record<string, string> } },
          ) => {
            this.fail?.('save', key);
            if (this.objects.has(key)) {
              throw Object.assign(new Error('precondition'), { code: 412 });
            }
            this.put(key, body, params.metadata.metadata);
          },
          getMetadata: async () => {
            const stored = read();
            return [
              { generation: stored.generation, metadata: stored.metadata },
            ];
          },
          download: async () => {
            this.fail?.('download', key);
            return [read().body];
          },
        };
      },
    };
  }
}

const KEK = Buffer.alloc(32, 9);
const XML = Buffer.from('<Invoice>PRIVATE-CUSTOMER-SENTINEL</Invoice>');
const HYBRID = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x80]);
const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

const gcs = new FakeGcs();
const storage = new PdfStorage();
Object.assign(storage, { storage: gcs });
const env = {
  key: process.env.SECRET_ENCRYPTION_KEY,
  bucket: process.env.INVOICE_PDF_BUCKET,
};

/** Assigning undefined to `process.env` would store the string "undefined". */
function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe('E-invoice archive publication (AUT-4299)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let siteId: string;
  const logged: string[] = [];
  let documentUnderTest: string;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = KEK.toString('base64');
    process.env.INVOICE_PDF_BUCKET = 'archive.test';
    // The sweeps under test are started by hand; the in-process cron must not race them.
    jest
      .spyOn(EInvoicePublicationService.prototype, 'publishPending')
      .mockResolvedValue();
    suite = await createVehicleStockSuite({
      configureModule: (builder) =>
        builder.overrideProvider(PdfStorage).useValue(storage),
    });
    siteId = (
      await suite.prisma.site.findFirstOrThrow({
        where: { tenant_id: suite.tenantId, code: 'MAIN' },
      })
    ).id;
    for (const level of ['warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((message: unknown) => {
          logged.push(String(message));
        });
    }
  }, 180_000);

  beforeEach(async () => {
    await removeDocuments();
    gcs.objects.clear();
    gcs.fail = undefined;
    logged.length = 0;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await removeDocuments();
    await teardownTestApp(suite.app, suite.prisma);
    restoreEnv('SECRET_ENCRYPTION_KEY', env.key);
    restoreEnv('INVOICE_PDF_BUCKET', env.bucket);
  });

  async function removeDocuments() {
    const { prisma } = suite;
    await prisma.eInvoiceArtifact.deleteMany();
    await prisma.eInvoiceDispatch.deleteMany();
    await prisma.eInvoiceValidation.deleteMany();
    await prisma.eInvoiceStage.deleteMany();
    await prisma.eInvoiceDocument.deleteMany();
  }

  async function stage(documentId: string, kind: 'XML' | 'HYBRID') {
    const bytes = kind === 'XML' ? XML : HYBRID;
    await suite.prisma.eInvoiceStage.create({
      data: {
        tenant_id: suite.tenantId,
        document_id: documentId,
        kind,
        encrypted_bytes: sealEInvoiceStage({
          tenantId: suite.tenantId,
          documentId,
          kind,
          bytes,
          kek: KEK,
        }),
        sha256: sha256(bytes),
      },
    });
  }

  /** What AUT-4295 commits with a number: document, XML staging, evidence and outbox row. */
  async function issuedDocument(profileCode = 'ZUGFERD_EN16931') {
    const { prisma, tenantId, legalEntityId, buyerId } = suite;
    const invoice = await prisma.invoice.create({
      data: {
        tenant_id: tenantId,
        customer_id: buyerId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        invoice_number: `RE-${randomUUID()}`,
        status: 'FINALIZED',
        due_date: new Date(),
        total_net: 100,
        total_tax: 19,
        total_gross: 119,
      },
    });
    const document = await prisma.eInvoiceDocument.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        invoice_id: invoice.id,
        profile_code: profileCode,
        profile_version: '2.6',
        snapshot_sha256: 'b'.repeat(64),
        xml_sha256: sha256(XML),
      },
    });
    const owned = { tenant_id: tenantId, document_id: document.id };
    await stage(document.id, 'XML');
    await prisma.eInvoiceValidation.create({
      data: {
        ...owned,
        kind: 'XML',
        content_sha256: sha256(XML),
        tool_version: '1.6.3',
        bundle_version: '1.10.0',
        bundle_sha256: 'c'.repeat(64),
        outcome: 'ACCEPT',
        report_sha256: 'd'.repeat(64),
        checked_at: new Date(),
      },
    });
    await prisma.eInvoiceDispatch.create({
      data: { ...owned, operation: 'PUBLISH', request_key: document.id },
    });
    return document.id;
  }

  /** One sweep, `minutes` later than now so that a backoff does not delay the test. */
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

  async function state(documentId: string) {
    const where = { tenant_id: suite.tenantId, document_id: documentId };
    const dispatch = await suite.prisma.eInvoiceDispatch.findFirstOrThrow({
      where,
    });
    const artifacts = await suite.prisma.eInvoiceArtifact.findMany({
      where,
      orderBy: { kind: 'desc' },
    });
    const stages = await suite.prisma.eInvoiceStage.findMany({
      where,
      orderBy: { kind: 'desc' },
    });
    return {
      publication: dispatch.state,
      code: dispatch.error_code,
      artifacts,
      staged: stages.map((row) => row.kind),
    };
  }

  /**
   * What a worker leaves behind when it dies between the XML and the hybrid: a claimed row that
   * nothing finished. A sweep before the lease ends must not touch it.
   */
  async function leaveClaimOpen(documentId: string, recordLost: boolean) {
    const where = { tenant_id: suite.tenantId, document_id: documentId };
    await suite.prisma.eInvoiceDispatch.updateMany({
      where,
      data: {
        state: 'VERIFYING',
        attempt: 1,
        lease_until: new Date(Date.now() + 5 * 60_000),
        retry_at: null,
        error_code: null,
      },
    });
    if (recordLost) await suite.prisma.eInvoiceArtifact.deleteMany({ where });

    await sweep();

    const held = await suite.prisma.eInvoiceDispatch.findFirstOrThrow({
      where,
    });
    expect(held).toMatchObject({ state: 'VERIFYING', attempt: 1 });
    expect(gcs.find('hybrid.pdf')).toBeUndefined();
  }

  const crashCases = [
    { name: 'a retry after XML keeps it and completes', foreign: false },
    { name: 'different existing bytes quarantine', foreign: true },
    {
      name: 'a crash after the XML record resumes when the lease expires',
      foreign: false,
      crashed: 'after-record',
    },
    {
      name: 'a crash before the XML record adopts the object after the lease',
      foreign: false,
      crashed: 'before-record',
    },
  ];

  it.each(crashCases)('EI14: $name', async ({ foreign, crashed }) => {
    const id = await issuedDocument();

    // The XML is published while the hybrid is not there yet.
    await sweep();
    const partial = await state(id);
    expect(partial.publication).toBe('PENDING');
    expect(partial.code).toBe('HYBRID_PENDING');
    expect(partial.artifacts.map((row) => row.kind)).toEqual(['XML']);
    expect(partial.staged).toEqual(['XML']);
    const xml = partial.artifacts[0];
    expect(xml).toMatchObject({
      sha256: sha256(XML),
      object_generation: gcs.find('factur-x.xml')?.generation,
      profile_code: 'ZUGFERD_EN16931',
      profile_version: '2.6',
      validation_outcome: 'ACCEPT',
    });

    await stage(id, 'HYBRID');
    if (crashed) await leaveClaimOpen(id, crashed === 'before-record');
    if (foreign) {
      const key = xml.object_key.replace('factur-x.xml', 'hybrid.pdf');
      gcs.put(key, Buffer.from('someone else'));
    }
    await sweep(30);

    const retried = await state(id);
    // A record lost in the crash is written anew, for the same object.
    const { id: recordId, verified_at, ...kept } = xml;
    expect(retried.artifacts[0]).toMatchObject(kept);
    if (crashed !== 'before-record') {
      expect(retried.artifacts[0]).toMatchObject({
        id: recordId,
        verified_at,
      });
    }
    expect(gcs.find('factur-x.xml')?.generation).toBe(xml.object_generation);
    if (foreign) {
      // Never overwritten, never adopted, not deliverable, nothing discarded.
      expect(retried.publication).toBe('QUARANTINED');
      expect(retried.code).toBe('OBJECT_MISMATCH');
      expect(retried.artifacts).toHaveLength(1);
      expect(retried.staged).toEqual(['XML', 'HYBRID']);
      expect(gcs.find('hybrid.pdf')?.body.toString()).toBe('someone else');
      await sweep(600);
      expect((await state(id)).publication).toBe('QUARANTINED');
    } else {
      expect(retried.publication).toBe('READY');
      expect(retried.artifacts.map((row) => row.sha256)).toEqual([
        sha256(XML),
        sha256(HYBRID),
      ]);
      expect(gcs.find('hybrid.pdf')?.body).toEqual(HYBRID);
      expect(retried.staged).toEqual([]);
    }
    expect(logged.join('\n')).not.toContain('SENTINEL');
  });

  const unverifiedCases = [
    {
      name: 'the read-back after the upload fails',
      expected: 'RETRYABLE',
      arrange: () => {
        gcs.fail = (step) => {
          if (step === 'download') throw new Error(XML.toString());
        };
      },
    },
    {
      name: 'the upload acknowledgement is lost',
      expected: 'RETRYABLE',
      arrange: () => {
        gcs.fail = (step, key) => {
          if (step !== 'save') return;
          gcs.fail = undefined;
          gcs.put(key, XML, bindingFor(key));
          throw new Error('socket hang up');
        };
      },
    },
    {
      name: 'the cleanup read of the generation fails',
      expected: 'READY',
      arrange: () => {
        let downloads = 0;
        gcs.fail = (step) => {
          if (step === 'download' && ++downloads > 1) {
            throw new Error('timeout');
          }
        };
      },
    },
  ];

  it.each(unverifiedCases)('EI15: $name', async ({ expected, arrange }) => {
    const id = await issuedDocument('XRECHNUNG_CII_3_0');
    documentUnderTest = id;
    arrange();

    await sweep();
    const unverified = await state(id);
    expect(unverified.staged).toEqual(['XML']);
    expect(unverified.publication).toBe(expected);
    const generation = gcs.find('factur-x.xml')?.generation;

    gcs.fail = undefined;
    await sweep(120);
    const verified = await state(id);
    expect(verified.publication).toBe('READY');
    expect(verified.staged).toEqual([]);
    expect(verified.artifacts).toMatchObject([
      { kind: 'XML', sha256: sha256(XML), object_generation: generation },
    ]);
    expect(logged.join('\n')).not.toContain('SENTINEL');
  });

  const inconsistencies = [
    {
      name: 'the staged bytes differ from the committed digest',
      code: 'STAGE_DIGEST_MISMATCH',
      arrange: async (id: string) => {
        await suite.prisma.eInvoiceDocument.update({
          where: { id },
          data: { xml_sha256: 'e'.repeat(64) },
        });
      },
    },
    {
      name: 'a recorded archive object was replaced',
      code: 'OBJECT_MISMATCH',
      arrange: async () => {
        await sweep();
        const [key] = [...gcs.objects.keys()];
        gcs.put(key, XML);
      },
    },
  ];

  it.each(inconsistencies)('quarantine: $name', async ({ code, arrange }) => {
    const id = await issuedDocument();
    await arrange(id);
    const stored = [...gcs.objects.keys()];

    await sweep(30);

    const after = await state(id);
    expect(after.publication).toBe('QUARANTINED');
    expect(after.code).toBe(code);
    expect(after.staged).toEqual(['XML']);
    expect([...gcs.objects.keys()]).toEqual(stored);
    expect(logged).toEqual([
      `E-invoice publication quarantined: document ${id}, rule ${code}.`,
    ]);
  });

  it('publishes a newer XRechnung behind a full batch of waiting documents', async () => {
    // One more than a batch of ZUGFeRD documents whose hybrid is never staged.
    for (let index = 0; index < 21; index += 1) await issuedDocument();
    const newer = await issuedDocument('XRECHNUNG_CII_3_0');

    await sweep();
    // The first batch is due again here, as at every run of the 20-minute schedule.
    await sweep(20);

    expect((await state(newer)).publication).toBe('READY');
  }, 60_000);

  /** The metadata a lost upload had already stored. */
  function bindingFor(key: string) {
    return {
      tenant_id: suite.tenantId,
      document_id: documentUnderTest,
      artifact_kind: key.endsWith('.xml') ? 'XML' : 'HYBRID',
      snapshot_sha256: 'b'.repeat(64),
      profile_code: 'XRECHNUNG_CII_3_0',
      profile_version: '2.6',
      pdf_sha256: sha256(XML),
    };
  }
});
