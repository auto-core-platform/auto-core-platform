/**
 * AUT-4298 (ADR-0054 §6, EI09): the ZUGFeRD hybrid of an issued invoice and credit note, built by
 * the PDF worker code from the frozen snapshot and the staged XML, published and read back. Real
 * Typst, pikepdf, KoSIT and veraPDF; only the GCS client is replaced.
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
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { DocumentBrandingAssetStorage } from '../src/document-branding/document-branding-asset-storage.js';
import { EInvoiceHybridService } from '../src/e-invoice/e-invoice-hybrid.service.js';
import { EInvoicePublicationService } from '../src/e-invoice/e-invoice-publication.service.js';
import { EInvoiceValidator } from '../src/e-invoice/e-invoice-validator.js';
import { einvoiceProfiles } from '../src/finance/einvoice/einvoice-profile.registry.js';
import type { EInvoiceProfile } from '../src/finance/einvoice/einvoice-profile.registry.js';
import { validateEInvoiceCandidate } from '../src/finance/einvoice/einvoice-validator.client.js';
import { InvoicePdfRenderer } from '../src/invoices/invoice-pdf.renderer.js';
import { TypstRenderError } from '../src/pdf-typst/typst-render.error.js';
import {
  inspectPdf,
  logoPng,
} from '../src/pdf-typst/typst-pdf.spec.support.js';
import { createHybridDocuments } from './helpers/e-invoice-hybrid-documents.js';
import { createVehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { createFakeGcs } from './support/fake-gcs.js';
import { installPdfPackager, veraPdfFailures } from './support/hybrid-tools.js';
import {
  startValidator,
  type ValidatorProcess,
} from './support/kosit-validator.js';
import { teardownTestApp } from './test-lifecycle.js';

const PROFILE = 'ZUGFERD_EN16931';
/** The profile is valid from 2027-01-04, so the clock of this file starts after that day. */
const ISSUE_INSTANT = new Date('2027-01-11T09:00:00Z');

let validatorUrl = '';

const validate = (profile: EInvoiceProfile, xml: Buffer) =>
  validateEInvoiceCandidate(
    {
      serviceUrl: validatorUrl,
      fetchIdToken: async () => 'test-token',
      deadlineMs: 60_000,
    },
    profile,
    xml,
  );

class LocalValidator extends EInvoiceValidator {
  protected request(_url: string, profile: EInvoiceProfile, xml: Buffer) {
    return validate(profile, xml);
  }
}

const gcs = createFakeGcs();
/** What the branding bucket answers for the logo frozen at issue. */
let storedLogo = logoPng;
const storage = new PdfStorage();
Object.assign(storage, { storage: gcs });

const ENV_NAMES = [
  'E_INVOICE_VALIDATOR_URL',
  'SECRET_ENCRYPTION_KEY',
  'INVOICE_PDF_BUCKET',
  'PDF_PACKAGER_PYTHON',
  'INVOICE_BRANDING_WRITER_ENABLED',
] as const;
const env = ENV_NAMES.map((name) => [name, process.env[name]] as const);

async function attachmentOf(pdf: Buffer): Promise<Buffer> {
  const task = getDocument({ data: Uint8Array.from(pdf), verbosity: 0 });
  const document = await task.promise;
  try {
    const attachments = [...((await document.getAttachments()) ?? [])];
    expect(attachments.map(([, entry]) => entry.filename)).toEqual([
      'factur-x.xml',
    ]);
    const content = await document.getAttachmentContent(attachments[0][0]);
    return Buffer.from(content as Uint8Array);
  } finally {
    await task.destroy();
  }
}

describe('E-invoice Factur-X hybrid (AUT-4298)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let service: ValidatorProcess;
  let documents: Awaited<ReturnType<typeof createHybridDocuments>>;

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
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.INVOICE_PDF_BUCKET = 'archive.test';
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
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
          .useValue(storage)
          .overrideProvider(DocumentBrandingAssetStorage)
          .useValue({ readGeneration: async () => storedLogo }),
    });
    documents = await createHybridDocuments(suite, PROFILE, removeDocuments);
  }, 300_000);

  beforeEach(async () => {
    await removeDocuments();
    gcs.objects.clear();
    storedLogo = logoPng;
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

  async function removeDocuments() {
    const { prisma } = suite;
    await prisma.eInvoiceDispatch.deleteMany();
    await prisma.eInvoiceArtifact.deleteMany();
    await prisma.eInvoiceValidation.deleteMany();
    await prisma.eInvoiceStage.deleteMany();
    await prisma.eInvoiceDocument.deleteMany();
  }

  async function sweep() {
    await suite.app
      .get(RequestContextService)
      .runAsWorker(
        suite.tenantId,
        () =>
          suite.app
            .get(EInvoicePublicationService)
            .publishTenant(suite.tenantId),
        { workerId: 'e-invoice-publication' },
      );
  }

  const publication = (documentId: string) =>
    suite.prisma.eInvoiceDispatch.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, document_id: documentId },
    });

  const documentOf = (
    parent: { invoice_id: string } | { credit_note_id: string },
  ) =>
    suite.prisma.eInvoiceDocument.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, ...parent },
    });

  it.each(['invoice', 'credit note'] as const)(
    'EI09: the hybrid of a %s after a master-data edit passes KoSIT and veraPDF, keeps the XML bytes and shows the frozen totals',
    async (kind) => {
      const { parent, facts } = await documents.issued(kind);
      const document = await documentOf(parent);
      await documents.editMasterData();

      // First pass: the XML is archived and the hybrid is asked for. Second pass: it is archived.
      await sweep();
      await sweep();

      expect(await publication(document.id)).toMatchObject({
        state: 'READY',
        error_code: null,
      });
      const hybrid = gcs.find(`${document.id}/hybrid.pdf`)!.body;
      const archivedXml = gcs.find(`${document.id}/factur-x.xml`)!.body;
      const extracted = await attachmentOf(hybrid);
      expect(extracted.equals(archivedXml)).toBe(true);

      expect(veraPdfFailures(hybrid)).toEqual([]);
      const profile = einvoiceProfiles.find(
        (entry) => entry.profileCode === PROFILE,
      )!;
      expect((await validate(profile, extracted)).decision).toBe('ACCEPT');

      const text = (await inspectPdf(hybrid)).pages
        .map((page) => page.text)
        .join(' ');
      for (const fact of [
        ...facts,
        'Muster Einkauf GmbH',
        'Bremsbelag',
        'Alter Briefkopf',
        'Alte Fusszeile',
        '100,00',
        '19,00',
        '119,00',
      ]) {
        expect(text).toContain(fact);
      }
      expect(text).not.toContain('Umbenannt');
      expect(extracted.toString('utf8')).toContain(
        '<ram:GrandTotalAmount>119.00</ram:GrandTotalAmount>',
      );
      expect(extracted.toString('utf8')).not.toContain('Umbenannt');
    },
    180_000,
  );

  it('withholds a document whose stored snapshot no longer matches the committed digest', async () => {
    const { parent } = await documents.issued('invoice');
    const document = await documentOf(parent);
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: document.invoice_id! },
    });
    await suite.prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        snapshot: { ...(invoice.snapshot as object), date: '2027-01-12' },
      },
    });

    await sweep();
    await sweep();

    expect(await publication(document.id)).toMatchObject({
      state: 'QUARANTINED',
      error_code: 'HYBRID_SNAPSHOT_DIGEST',
    });
    expect(gcs.find(`${document.id}/hybrid.pdf`)).toBeUndefined();
  }, 120_000);

  it.each([
    [
      'the frozen logo no longer has its digest',
      'HYBRID_RENDER_INPUT',
      () => {
        storedLogo = Buffer.from('another logo');
      },
    ],
    [
      'the renderer rejects the input for good',
      'HYBRID_RENDER_FAILED',
      () => {
        jest
          .spyOn(InvoicePdfRenderer.prototype, 'render')
          .mockRejectedValueOnce(
            new TypstRenderError('COMPILE_FAILED', 'compiler rejected input'),
          );
      },
    ],
  ])(
    'quarantines a document when %s',
    async (_case, rule, arrange) => {
      const { parent } = await documents.issued('invoice');
      const document = await documentOf(parent);
      arrange();

      await sweep();
      await sweep();

      expect(await publication(document.id)).toMatchObject({
        state: 'QUARANTINED',
        error_code: rule,
      });
      expect(gcs.find(`${document.id}/hybrid.pdf`)).toBeUndefined();
    },
    120_000,
  );

  it('builds one hybrid when the worker task is delivered again', async () => {
    const { parent } = await documents.issued('invoice');
    const document = await documentOf(parent);
    const build = () =>
      suite.app
        .get(RequestContextService)
        .runAsWorker(
          suite.tenantId,
          () =>
            suite.app
              .get(EInvoiceHybridService)
              .buildHybrid(suite.tenantId, document.id),
          { workerId: 'e-invoice-hybrid' },
        );

    await build();
    const first = await suite.prisma.eInvoiceStage.findFirstOrThrow({
      where: { document_id: document.id, kind: 'HYBRID' },
    });
    await build();

    const stages = await suite.prisma.eInvoiceStage.findMany({
      where: { document_id: document.id, kind: 'HYBRID' },
    });
    expect(stages.map((row) => row.sha256)).toEqual([first.sha256]);
  }, 120_000);

  it('builds nothing for another tenant', async () => {
    const { parent } = await documents.issued('invoice');
    const document = await documentOf(parent);
    const other = randomUUID();

    await suite.app
      .get(RequestContextService)
      .runAsWorker(
        other,
        () =>
          suite.app.get(EInvoiceHybridService).buildHybrid(other, document.id),
        { workerId: 'e-invoice-hybrid' },
      );

    const stages = await suite.prisma.eInvoiceStage.findMany({
      where: { document_id: document.id },
    });
    expect(stages.map((row) => row.kind)).toEqual(['XML']);
  }, 120_000);
});
