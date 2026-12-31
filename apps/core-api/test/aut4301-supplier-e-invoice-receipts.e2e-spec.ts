/**
 * AUT-4301 (ADR-0054 section 8): received supplier e-invoices. GCS and the validator service are
 * fakes; files are read by the real isolated process.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { sha256Of } from '../src/e-invoice/inbound/supplier-e-invoice-archive.js';
import type { SupplierEInvoiceUploadResultDto } from '../src/e-invoice/inbound/supplier-e-invoice.dto.js';
import { resolveInboundEInvoiceProfile } from '../src/finance/einvoice/einvoice-profile.registry.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanUpReceivingCompany,
  createReceivingCompany,
  createSupplierEInvoiceApp,
  REPORT_SHA,
} from './support/supplier-e-invoice-e2e.js';
import {
  ciiInvoice,
  pdfWithAttachments,
  SAMPLE_ISSUE_DATE,
  type SampleInvoice,
  ublInvoice,
  XRECHNUNG_GUIDELINE,
  ZUGFERD_GUIDELINE,
} from './support/supplier-e-invoice-samples.js';
import {
  createSiteMemberBearer,
  createTenantAwarePrisma,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ROUTE = '/api/supplier-e-invoices';
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

type Company = {
  tenant: TestTenantResult;
  legalEntityId: string;
  siteId: string;
};

describe('Received supplier e-invoices (AUT-4301)', () => {
  let e2e: Awaited<ReturnType<typeof createSupplierEInvoiceApp>>;
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let own: Company;
  let otherCompanyId: string;
  let foreign: Company;
  let bearer: string;
  /** Works on the other company of the same tenant. */
  let otherCompanyBearer: string;
  let foreignBearer: string;

  beforeAll(async () => {
    e2e = await createSupplierEInvoiceApp();
    ({ app } = e2e);
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);

    own = await createReceivingCompany(basePrisma, 'aut4301-own');
    prisma = createTenantAwarePrisma(basePrisma, own.tenant.tenantId);
    bearer = await createSiteMemberBearer(
      basePrisma,
      auth,
      own.tenant,
      'ACCOUNTING',
      own.siteId,
    );
    const other = await prisma.legalEntity.create({
      data: {
        tenant_id: own.tenant.tenantId,
        name: 'Zweite Firma GmbH',
        country_iso: 'DE',
      },
    });
    otherCompanyId = other.id;
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: own.tenant.tenantId,
        legal_entity_id: other.id,
        code: 'ZWEI',
        name: 'Zweiter Standort',
      },
    });
    otherCompanyBearer = await createSiteMemberBearer(
      basePrisma,
      auth,
      own.tenant,
      'OWNER',
      otherSite.id,
    );
    foreign = await createReceivingCompany(basePrisma, 'aut4301-foreign');
    foreignBearer = await createSiteMemberBearer(
      basePrisma,
      auth,
      foreign.tenant,
      'ACCOUNTING',
      foreign.siteId,
    );
  }, 120_000);

  afterAll(async () => {
    for (const company of [own, foreign]) {
      if (company) {
        await cleanUpReceivingCompany(basePrisma, company.tenant.tenantId);
      }
    }
    e2e?.restoreEnv();
    await teardownTestApp(app, basePrisma);
  }, 60_000);

  beforeEach(() => {
    e2e.validator.answer = 'ACCEPT';
  });

  function post(files: Buffer[], legalEntityId = own.legalEntityId) {
    const upload = request(app.getHttpServer())
      .post(ROUTE)
      .set('Authorization', bearer)
      .field('legalEntityId', legalEntityId);
    for (const [index, file] of files.entries()) {
      void upload.attach('files', file, `${index}.dat`);
    }
    return upload;
  }

  async function receive(
    ...files: Buffer[]
  ): Promise<SupplierEInvoiceUploadResultDto[]> {
    const response = await post(files).expect(201);
    return response.body.results;
  }

  async function receiveOne(file: Buffer) {
    const [result] = await receive(file);
    if (!result.receipt) throw new Error(`Not received: ${result.errorCode}`);
    return result.receipt;
  }

  const get = (path: string, authorization = bearer) =>
    request(app.getHttpServer())
      .get(`${ROUTE}/${path}`)
      .set('Authorization', authorization);

  const validate = (id: string, authorization = bearer) =>
    request(app.getHttpServer())
      .post(`${ROUTE}/${id}/validate`)
      .set('Authorization', authorization);

  /** Lets a repeated check run without waiting a minute. */
  const forgetLastCheck = (id: string) =>
    prisma.supplierEInvoiceReceipt.updateMany({
      where: { id },
      data: { last_check_at: null },
    });

  const codes = (receipt: { findings: { code: string }[] }) =>
    receipt.findings.map((finding) => finding.code);

  const objectsOf = (file: Buffer) =>
    [...e2e.gcs.objects.keys()].filter((key) => key.includes(sha256Of(file)));

  it.each<[string, (sample: SampleInvoice) => Buffer, string]>([
    ['CII', ciiInvoice, ZUGFERD_GUIDELINE],
    ['UBL', ublInvoice, XRECHNUNG_GUIDELINE],
  ])('receives and checks a %s invoice', async (syntax, build, guideline) => {
    const xml = build({ number: `OK-${syntax}` });
    const receipt = await receiveOne(xml);
    const profile = resolveInboundEInvoiceProfile(syntax, guideline);
    if (!profile) throw new Error(`No profile for ${syntax}`);
    const uploader = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: `e2e-accounting-${own.tenant.tenantId}` },
      select: { id: true },
    });

    expect(receipt).toMatchObject({
      legalEntityId: own.legalEntityId,
      status: 'VALID',
      source: 'UPLOAD',
      filename: '0.dat',
      uploadedAt: expect.stringMatching(ISO_INSTANT),
      uploadedBy: { id: uploader.id },
      mediaType: 'application/xml',
      sizeBytes: xml.length,
      sha256: sha256Of(xml),
      syntax,
      profileCode: profile.profileCode,
      profileVersion: profile.profileVersion,
      findings: [],
      facts: {
        invoiceNumber: `OK-${syntax}`,
        issueDate: SAMPLE_ISSUE_DATE,
        grandTotal: '119.00',
      },
      validations: [
        {
          outcome: 'ACCEPT',
          contentSha256: sha256Of(xml),
          profileCode: profile.profileCode,
          profileVersion: profile.profileVersion,
          toolVersion: profile.validatorVersion,
          bundleVersion: profile.bundleVersion,
          bundleSha256: profile.bundleSha256,
          reportSha256: REPORT_SHA,
          ruleIds: [],
          checkedAt: expect.stringMatching(ISO_INSTANT),
        },
      ],
    });
    // Nothing about the storage leaves the server, and without a vendor there is no bill.
    expect(JSON.stringify(receipt)).not.toMatch(/storage|generation|archive/);
    expect(await prisma.purchaseInvoice.count()).toBe(0);

    const download = await get(`${receipt.id}/original`).expect(200);
    expect(download.headers).toMatchObject({
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': expect.stringMatching(/^attachment/),
    });
    await validate(receipt.id).expect(409);
  });

  it('takes the invoice out of a PDF and keeps both files', async () => {
    const xml = ciiInvoice({ number: 'PDF-1' });
    const pdf = pdfWithAttachments([{ name: 'invoice.bin', content: xml }]);
    const receipt = await receiveOne(pdf);

    expect(receipt).toMatchObject({ status: 'VALID', hasXml: true });
    expect(objectsOf(pdf)).toHaveLength(2);
    const original = await get(`${receipt.id}/original`)
      .responseType('blob')
      .expect(200);
    expect(sha256Of(original.body as Buffer)).toBe(sha256Of(pdf));
    await get(`${receipt.id}/xml`)
      .expect(200)
      .expect('Content-Type', /application\/xml/);
  }, 30_000);

  it('keeps a PDF without XML as no e-invoice', async () => {
    const pdf = pdfWithAttachments();
    const receipt = await receiveOne(pdf);

    expect(receipt).toMatchObject({
      status: 'NO_E_INVOICE',
      hasXml: false,
      findings: [],
      validations: [],
    });
    expect(objectsOf(pdf)).toHaveLength(1);
    const missing = await get(`${receipt.id}/xml`).expect(404);
    expect(missing.body.code).toBe('SUPPLIER_E_INVOICE_XML_MISSING');
  }, 30_000);

  it.each([
    [
      'a PDF with two invoices',
      'AMBIGUOUS_PAYLOAD',
      pdfWithAttachments([
        { name: 'factur-x.xml', content: ciiInvoice({ number: 'TWO-1' }) },
        { name: 'factur-x.xml', content: ciiInvoice({ number: 'TWO-2' }) },
      ]),
    ],
    ['a broken PDF', 'PDF_UNREADABLE', Buffer.from('%PDF-1.7 broken')],
    [
      'an XML with a DOCTYPE',
      'XML_DECLARATION_FORBIDDEN',
      Buffer.from('<!DOCTYPE Invoice><Invoice/>'),
    ],
  ])(
    'sends %s to review and keeps the original',
    async (_name, code, file) => {
      const receipt = await receiveOne(file);

      expect(receipt).toMatchObject({
        status: 'NEEDS_REVIEW',
        validations: [],
      });
      expect(receipt.findings).toEqual([{ code, severity: 'error' }]);
      const original = await get(`${receipt.id}/original`)
        .responseType('blob')
        .expect(200);
      expect(sha256Of(original.body as Buffer)).toBe(sha256Of(file));
    },
    30_000,
  );

  it.each([
    ['a failed validation', 'RULE_FAILED'],
    ['a reference conflict', 'REFERENCE_CONFLICT'],
  ])('EI18: sends %s to review and never books it', async (_name, code) => {
    const number = `EI18-${code}`;
    const earlier =
      code === 'REFERENCE_CONFLICT'
        ? await receiveOne(ublInvoice({ number }))
        : null;
    if (!earlier) e2e.validator.answer = 'REJECT';

    const spaced = number.toLowerCase().replace('-', ' - ');
    const receipt = await receiveOne(
      ublInvoice({ number: earlier ? spaced : number, note: 'other bytes' }),
    );

    expect(receipt.status).toBe('NEEDS_REVIEW');
    expect(receipt.findings).toEqual([
      earlier
        ? { code, severity: 'error', receiptId: earlier.id }
        : { code, severity: 'error', ruleId: 'BR-CO-15' },
    ]);
    expect(receipt.validations).toHaveLength(1);
    expect(await prisma.purchaseInvoice.count()).toBe(0);
    if (earlier) {
      const unchanged = await get(earlier.id).expect(200);
      expect(unchanged.body).toEqual(earlier);
    }
  });

  it('flags exactly one of two parallel receipts with the same reference', async () => {
    const number = 'PARALLEL-1';
    const receipts = await Promise.all([
      receiveOne(ublInvoice({ number, note: 'one' })),
      receiveOne(ublInvoice({ number, note: 'two' })),
    ]);
    expect(receipts.map((receipt) => receipt.status).sort()).toEqual([
      'NEEDS_REVIEW',
      'VALID',
    ]);
  });

  it('stays pending while the validator is down, then a retry finishes it', async () => {
    e2e.validator.answer = 'DOWN';
    const receipt = await receiveOne(ciiInvoice({ number: 'DOWN-1' }));
    expect(receipt).toMatchObject({
      status: 'VALIDATION_PENDING',
      facts: { invoiceNumber: 'DOWN-1' },
      validations: [],
    });
    const again = await validate(receipt.id).expect(200);
    expect(again.body.status).toBe('VALIDATION_PENDING');
    const tooSoon = await validate(receipt.id).expect(409);
    expect(tooSoon.body.code).toBe('SUPPLIER_E_INVOICE_CHECK_TOO_SOON');
    await forgetLastCheck(receipt.id);

    e2e.validator.answer = 'ACCEPT';
    const done = await validate(receipt.id).expect(200);
    expect(done.body).toMatchObject({
      status: 'VALID',
      validations: [{ outcome: 'ACCEPT', reportSha256: REPORT_SHA }],
    });
    const refused = await validate(receipt.id).expect(409);
    expect(refused.body.code).toBe('SUPPLIER_E_INVOICE_ALREADY_CHECKED');
  });

  it('hides a receipt from another company and another tenant', async () => {
    e2e.validator.answer = 'DOWN';
    const { id } = await receiveOne(ciiInvoice({ number: 'HIDDEN-1' }));

    for (const stranger of [otherCompanyBearer, foreignBearer]) {
      await get(id, stranger).expect(404);
      await get(`${id}/original`, stranger).expect(404);
      await get(`${id}/xml`, stranger).expect(404);
      await validate(id, stranger).expect(404);
    }
    for (const companyId of [otherCompanyId, foreign.legalEntityId]) {
      await post([ciiInvoice()], companyId).expect(404);
    }
  });

  it('reports another recipient and keeps the chosen company', async () => {
    const receipt = await receiveOne(
      ciiInvoice({ number: 'OTHER-1', buyerName: 'Zweite Firma GmbH' }),
    );
    expect(receipt).toMatchObject({
      status: 'NEEDS_REVIEW',
      legalEntityId: own.legalEntityId,
    });
    expect(codes(receipt)).toEqual(['RECIPIENT_MISMATCH']);
  });

  it('keeps one original when the same file comes twice', async () => {
    const xml = ciiInvoice({ number: 'TWICE-1' });
    const first = await receiveOne(xml);
    const [second] = await receive(xml);

    expect(second).toEqual({
      filename: '0.dat',
      outcome: 'DUPLICATE',
      receipt: first,
    });
    expect(objectsOf(xml)).toHaveLength(1);
    const audit = await prisma.auditLog.findMany({
      where: { entity_type: 'SupplierEInvoiceReceipt', entity_id: first.id },
    });
    expect(audit).toEqual([
      expect.objectContaining({
        action: 'UPDATE',
        after: expect.objectContaining({ event: 'REPEATED_UPLOAD' }),
      }),
    ]);

    const parallel = ciiInvoice({ number: 'TWICE-2' });
    const outcomes = (
      await Promise.all([receive(parallel), receive(parallel)])
    ).map(([result]) => result.outcome);
    expect(outcomes.sort()).toEqual(['DUPLICATE', 'RECEIVED']);
  });

  it('rejects single files without touching the others', async () => {
    const results = await receive(
      Buffer.from('plain text'),
      Buffer.alloc(0),
      Buffer.alloc(10 * 1024 * 1024 + 1, 'a'),
      ciiInvoice({ number: 'GOOD-1' }),
    );
    expect(
      results.map(({ outcome, errorCode }) => errorCode ?? outcome),
    ).toEqual([
      'SUPPLIER_E_INVOICE_FILE_TYPE_UNSUPPORTED',
      'SUPPLIER_E_INVOICE_FILE_EMPTY',
      'SUPPLIER_E_INVOICE_FILE_TOO_LARGE',
      'RECEIVED',
    ]);
    const none = await post([]).expect(400);
    expect(none.body.code).toBe('SUPPLIER_E_INVOICE_FILES_REQUIRED');
  });
});
