import type { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import type { DunningApprovalDto } from '../src/finance/dunning/notice/dunning-notice.dto.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import {
  inspectPdf,
  installTypst,
} from '../src/pdf-typst/typst-pdf.spec.support.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { confirmDocumentBrandTheme } from './invoice-branding-archive-test-utils.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  resolveTestMainSiteId,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Dunning notice PDF (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let tenantId: string;
  let token: string;
  let admin: string;
  let accounting: string;
  let sales: string;
  let seq = 0;
  const archive = createInMemoryPdfArchive('e2e-dunning');

  const api = () => request(app.getHttpServer());

  const setDunning = (enabled: boolean) =>
    prisma.financeSettings.update({
      where: { tenant_id: tenantId },
      data: { dunning_enabled: enabled },
    });

  const setIban = (iban: string | null) =>
    prisma.legalEntity.update({
      where: { id: fixture.ownership.legal_entity_id },
      data: { iban },
    });

  /** A private customer with one invoice due 22 days ago (level 1). */
  const overdueInvoice = async () => {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: `Muster${(seq += 1)}`,
      },
    });
    const invoice = await fixture.invoice(`RE-PDF-${seq}`, 100);
    const due = addDays(viennaToday(), -22);
    return prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        customer_id: customer.id,
        due_date: new Date(`${due}T12:00:00.000Z`),
        date_day: new Date(`${addDays(due, -14)}T00:00:00.000Z`),
      },
    });
  };

  const approve = (invoiceId: string) =>
    api()
      .post('/api/finance/dunning/approve')
      .set('Authorization', admin)
      .set('Idempotency-Key', randomUUID())
      .send({
        legalEntityId: fixture.ownership.legal_entity_id,
        positions: [{ invoiceId, level: 1 }],
      });

  const approvedNotice = async () => {
    const invoice = await overdueInvoice();
    const response = await approve(invoice.id).expect(200);
    const [notice] = (response.body as DunningApprovalDto).notices;
    return { notice, invoice };
  };

  const generate = (id: string, auth = admin) =>
    api()
      .post(`/api/finance/dunning/notices/${id}/pdf`)
      .set('Authorization', auth);

  const download = (id: string, auth = admin) =>
    api()
      .get(`/api/finance/dunning/notices/${id}/pdf`)
      .set('Authorization', auth)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    installTypst();
    app = await createE2eApp(
      (builder) => builder.overrideProvider(PdfStorage).useValue(archive),
      { productionErrorFilter: true },
    );
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'dunning-pdf');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    fixture = await bankFixture(prisma, tenantId);
    const auth = app.get(AuthService);
    token = createTestAuthToken(auth, tenant);
    admin = `Bearer ${token}`;
    accounting = await createSiteMemberBearer(
      base,
      auth,
      tenant,
      'ACCOUNTING',
      await resolveTestMainSiteId(base, tenant.tenantId),
    );
    sales = await createMemberBearer(base, auth, tenant, 'SALES');
    await fixture.enable(false);
    await setDunning(true);
    await setIban(fixture.receivingIban);
  }, 180_000);

  afterAll(async () => {
    if (!app) return;
    try {
      await prisma.documentBrandProfile.deleteMany({
        where: { tenant_id: tenantId },
      });
      await cleanupTestTenantGraph(base, tenantId);
    } finally {
      await teardownTestApp(app, base);
    }
  });

  it('answers 404 with the flag off and 200 with it on', async () => {
    const { notice } = await approvedNotice();

    await setDunning(false);
    await generate(notice.id).expect(404);
    await download(notice.id).expect(404);
    await setDunning(true);

    // Not generated yet.
    await download(notice.id).expect(404);
    await generate(notice.id).expect(200);
    const pdf = await download(notice.id).expect(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdf.headers['content-disposition']).toContain(
      `${notice.noticeNumber}.pdf`,
    );
  });

  it('archives once with bucket, key and SHA-256 and protects the archive', async () => {
    const { notice, invoice } = await approvedNotice();

    const first = await generate(notice.id).expect(200);
    const second = await generate(notice.id).expect(200);
    const pdf = await download(notice.id).expect(200);

    const sha256 = createHash('sha256')
      .update(pdf.body as Buffer)
      .digest('hex');
    expect(first.body).toMatchObject({ status: 'READY', sha256 });
    expect(second.body).toEqual(first.body);
    const stored = await prisma.dunningNotice.findFirstOrThrow({
      where: { tenant_id: tenantId, id: notice.id },
    });
    expect(stored.pdf_archive_bucket).toBe('e2e-dunning');
    expect(stored.pdf_archive_key).toContain(
      `dunning-notice-archives/${tenantId}/${notice.id}/`,
    );
    expect(stored.pdf_archive_sha256).toBe(sha256);
    const text = (await inspectPdf(pdf.body as Buffer)).pages
      .map((page) => page.text)
      .join(' ');
    expect(text).toContain(invoice.invoice_number);
    expect(text).toContain(fixture.receivingIban);
    await expect(
      prisma.dunningNotice.update({
        where: { id: notice.id },
        data: { pdf_archive_sha256: '0'.repeat(64) },
      }),
    ).rejects.toThrow(/immutable/i);
  });

  it('prints the letterhead frozen at approval, not the current one', async () => {
    const brand = (headerText: string) =>
      confirmDocumentBrandTheme({
        app,
        authToken: token,
        legalEntityId: fixture.ownership.legal_entity_id,
        logoAssetId: null,
        headerText,
      });
    await brand('Briefkopf bei Freigabe');
    const { notice } = await approvedNotice();
    await brand('Briefkopf danach');

    await generate(notice.id).expect(200);
    const pdf = await download(notice.id).expect(200);

    const [page] = (await inspectPdf(pdf.body as Buffer)).pages;
    expect(page.text).toContain('Briefkopf bei Freigabe');
    expect(page.text).not.toContain('Briefkopf danach');
  });

  it('lets accounting download but not generate; SALES gets 403', async () => {
    const { notice } = await approvedNotice();

    await generate(notice.id, accounting).expect(403);
    await generate(notice.id, sales).expect(403);
    await download(notice.id, sales).expect(403);
    await generate(notice.id).expect(200);
    await download(notice.id, accounting).expect(200);
    await generate(randomUUID()).expect(404);
  });

  it('blocks the approval with a clear message when bank details are missing', async () => {
    const invoice = await overdueInvoice();
    await setIban(null);
    try {
      const response = await approve(invoice.id).expect(422);
      expect(response.body).toMatchObject({
        code: 'DUNNING_BANK_DETAILS_MISSING',
      });
      expect(
        await prisma.dunningNoticePosition.count({
          where: { tenant_id: tenantId, invoice_id: invoice.id },
        }),
      ).toBe(0);
    } finally {
      await setIban(fixture.receivingIban);
    }
  });
});
