import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { jest } from '@jest/globals';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  buildFixturePdf,
  CONTROL_FIXTURE_FIELDS,
  type FixtureField,
} from '../src/settings/privacy-declaration/privacy-declaration-pdf.spec.support.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const route = '/api/settings/privacy-declaration-templates';
const CONSENT_FIELD = 'consent_email';
const NOTICE_TEXT = 'Ich willige in E-Mails zur Auftragskommunikation ein.';

const consentManifest = (field = CONSENT_FIELD) => [
  {
    pdfField: field,
    kind: 'CONSENT',
    purpose: 'ORDER_COMMUNICATION',
    channel: 'EMAIL',
    required: false,
    textSnapshot: NOTICE_TEXT,
  },
];

const goodFields = (extra: FixtureField[] = []): FixtureField[] => [
  ...CONTROL_FIXTURE_FIELDS,
  { name: CONSENT_FIELD, type: 'checkbox' },
  ...extra,
];

describe('privacy declaration templates (e2e, AUT-2732)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let ownerA: string;
  let adminA: string;
  let ownerB: string;
  let entityA: string;
  const roleBearers: Array<[string, string]> = [];

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenantA = await createTestTenant(basePrisma, 'privacy-a');
    tenantB = await createTestTenant(basePrisma, 'privacy-b');
    ownerA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'OWNER',
    );
    adminA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'ADMIN',
    );
    ownerB = await createMemberBearer(
      basePrisma,
      authService,
      tenantB,
      'OWNER',
    );
    for (const role of ['SALES', 'TECH', 'ACCOUNTING'] as const) {
      roleBearers.push([
        role,
        await createMemberBearer(basePrisma, authService, tenantA, role),
      ]);
    }
    prisma = createTenantAwarePrisma(basePrisma, tenantA.tenantId);
    entityA = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    for (const tenant of [tenantA, tenantB]) {
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  beforeEach(async () => {
    await prisma.privacyDeclarationTemplateVersion.deleteMany({
      where: { tenant_id: tenantA.tenantId },
    });
    await prisma.privacyDeclarationTemplate.deleteMany({
      where: { tenant_id: tenantA.tenantId },
    });
  });

  const upload = (
    pdf: Buffer,
    bearer = adminA,
    fields: Record<string, string> = {},
  ) =>
    request(app.getHttpServer())
      .post(`${route}/versions`)
      .set('Authorization', bearer)
      .field({
        legalEntityId: entityA,
        customerType: 'PRIVATE',
        noticeTextVersion: '2026-12',
        consentTextVersion: '2026-12',
        ...fields,
      })
      .attach('file', pdf, 'dse.pdf');

  const patch = (id: string, body: Record<string, unknown>, bearer = adminA) =>
    request(app.getHttpServer())
      .patch(`${route}/versions/${id}`)
      .set('Authorization', bearer)
      .send(body);

  const act = (
    id: string,
    action: 'validate' | 'publish' | 'retire',
    bearer = adminA,
  ) =>
    request(app.getHttpServer())
      .post(`${route}/versions/${id}/${action}`)
      .set('Authorization', bearer);

  /** Uploads a PDF and sets its manifest; returns the draft id. */
  async function draft(
    fields: FixtureField[],
    manifest: Record<string, unknown>[] = consentManifest(),
  ): Promise<string> {
    const created = await upload(buildFixturePdf(fields));
    expect(created.status).toBe(201);
    const saved = await patch(created.body.id, { fieldManifest: manifest });
    expect(saved.status).toBe(200);
    return created.body.id as string;
  }

  it('WHEN a valid PDF is uploaded, described and published THEN the version is PUBLISHED with the exact PDF hash', async () => {
    const pdf = buildFixturePdf(goodFields());
    const created = await upload(pdf, adminA, { requiresResign: 'true' });
    expect(created.status).toBe(201);
    expect(created.body).toEqual(
      expect.objectContaining({
        status: 'DRAFT',
        versionNumber: 1,
        requiresResign: true,
        pdfSha256: createHash('sha256').update(pdf).digest('hex'),
        pdfSizeBytes: pdf.length,
      }),
    );
    expect(
      created.body.check.fields.map((f: { name: string }) => f.name),
    ).toEqual(expect.arrayContaining([CONSENT_FIELD, 'ACP~RequestId']));
    const saved = await patch(created.body.id, {
      fieldManifest: consentManifest(),
    });
    expect(saved.body.check.ok).toBe(true);
    const checked = await act(created.body.id, 'validate');
    expect(checked.status).toBe(200);
    expect(checked.body.check).toEqual(
      expect.objectContaining({ ok: true, issues: [] }),
    );
    const published = await act(created.body.id, 'publish', ownerA);
    expect(published.status).toBe(200);
    expect(published.body).toEqual(
      expect.objectContaining({
        status: 'PUBLISHED',
        pdfSha256: created.body.pdfSha256,
      }),
    );
    expect(published.body.publishedAt).toEqual(expect.any(String));
    const list = await request(app.getHttpServer())
      .get(route)
      .set('Authorization', adminA);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toEqual(
      expect.objectContaining({
        customerType: 'PRIVATE',
        legalEntityId: entityA,
      }),
    );
    expect(JSON.stringify(list.body)).not.toContain('pdfBytes');
  });

  it('WHEN a PDF with a pre-ticked consent is published THEN it fails with the field name and the reason', async () => {
    const id = await draft([
      ...CONTROL_FIXTURE_FIELDS,
      { name: CONSENT_FIELD, type: 'checkbox', checked: true },
    ]);
    const res = await act(id, 'publish');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('PRIVACY_TEMPLATE_INVALID');
    expect(res.body.message).toContain(CONSENT_FIELD);
    expect(res.body.message).toContain('ticked');
    const stored =
      await prisma.privacyDeclarationTemplateVersion.findFirstOrThrow({
        where: { id },
      });
    expect(stored.status).toBe('DRAFT');
    const reloaded = await act(id, 'validate');
    expect(reloaded.body.check.issues).toEqual([
      expect.objectContaining({
        rule: 'CHECKBOX_PRESELECTED',
        field: CONSENT_FIELD,
      }),
    ]);
  });

  it('WHEN a manifest field is missing in the PDF THEN the check fails for that field', async () => {
    const id = await draft(goodFields(), consentManifest('consent_sms'));
    const res = await act(id, 'publish');
    expect(res.status).toBe(422);
    expect(res.body.message).toContain('consent_sms');
    const check = (await act(id, 'validate')).body.check;
    expect(check.ok).toBe(false);
    expect(check.issues).toEqual([
      expect.objectContaining({
        rule: 'PDF_FIELD_MISSING',
        field: 'consent_sms',
      }),
    ]);
  });

  it('flags a consent that is not a checkbox, an empty consent text and control fields that are missing or visible', async () => {
    const id = await draft(
      [
        { name: 'ACP~RequestId', type: 'text' },
        { name: 'ACP~TemplateVersionId', type: 'text', hidden: true },
        { name: CONSENT_FIELD, type: 'text' },
      ],
      [{ ...consentManifest()[0], textSnapshot: '   ' }],
    );
    const issues = (await act(id, 'validate')).body.check.issues as Array<{
      rule: string;
      field: string;
    }>;
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'PDF_FIELD_WRONG_TYPE',
          field: CONSENT_FIELD,
        }),
        expect.objectContaining({
          rule: 'CONSENT_TEXT_EMPTY',
          field: CONSENT_FIELD,
        }),
        expect.objectContaining({
          rule: 'CONTROL_FIELD_NOT_HIDDEN',
          field: 'ACP~RequestId',
        }),
        expect.objectContaining({
          rule: 'CONTROL_FIELD_MISSING',
          field: 'ACP~ControllerLegalEntityId',
        }),
      ]),
    );
  });

  it('WHEN a version is published THEN PDF, manifest and text versions cannot change any more (409, also for the owner)', async () => {
    const id = await draft(goodFields());
    expect((await act(id, 'publish')).status).toBe(200);
    for (const bearer of [adminA, ownerA]) {
      for (const body of [
        { fieldManifest: [] },
        { noticeTextVersion: '2027-01' },
        { consentTextVersion: '2027-01' },
        { requiresResign: true },
      ]) {
        const res = await patch(id, body, bearer);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('PRIVACY_TEMPLATE_VERSION_LOCKED');
      }
    }
    expect((await act(id, 'publish')).status).toBe(409);
    const stored =
      await prisma.privacyDeclarationTemplateVersion.findFirstOrThrow({
        where: { id },
      });
    expect(stored.notice_text_version).toBe('2026-12');
    expect(stored.requires_resign).toBe(false);
  });

  it('keeps a published version unchangeable in the database, even for direct SQL', async () => {
    const id = await draft(goodFields());
    await act(id, 'publish');
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "privacy_declaration_template_versions" SET "pdf_sha256" = '${'b'.repeat(64)}' WHERE "id" = '${id}'`,
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "privacy_declaration_template_versions" SET "field_manifest" = '[]' WHERE "id" = '${id}'`,
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "privacy_declaration_template_versions" SET "status" = 'DRAFT', "published_at" = NULL WHERE "id" = '${id}'`,
      ),
    ).rejects.toThrow();
  });

  it('WHEN the manifest changes between the check and the publish THEN publish answers 409 and the version stays DRAFT', async () => {
    const id = await draft(goodFields());
    const delegate = basePrisma.privacyDeclarationTemplateVersion;
    const realFindFirst = delegate.findFirst.bind(delegate);
    const spy = jest
      .spyOn(delegate, 'findFirst')
      .mockImplementationOnce(((args: Parameters<typeof realFindFirst>[0]) =>
        realFindFirst(args).then(async (row) => {
          await delegate.updateMany({
            where: { id },
            data: { notice_text_version: '2027-01' },
          });
          return row;
        })) as unknown as typeof delegate.findFirst);
    let res: Awaited<ReturnType<typeof act>>;
    try {
      res = await act(id, 'publish');
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PRIVACY_TEMPLATE_PUBLISH_CONFLICT');
    const stored =
      await prisma.privacyDeclarationTemplateVersion.findFirstOrThrow({
        where: { id },
      });
    expect(stored.status).toBe('DRAFT');
    expect(stored.notice_text_version).toBe('2027-01');
  });

  it('WHEN a new version is published THEN the previous one becomes RETIRED and only one stays PUBLISHED', async () => {
    const first = await draft(goodFields());
    await act(first, 'publish');
    const second = await draft(goodFields());
    const published = await act(second, 'publish');
    expect(published.status).toBe(200);
    expect(published.body.versionNumber).toBe(2);
    const rows = await prisma.privacyDeclarationTemplateVersion.findMany({
      where: { tenant_id: tenantA.tenantId },
      orderBy: { version_number: 'asc' },
      select: { status: true, retired_at: true },
    });
    expect(rows.map((row) => row.status)).toEqual(['RETIRED', 'PUBLISHED']);
    expect(rows[0].retired_at).not.toBeNull();
    expect((await patch(first, { requiresResign: true })).status).toBe(409);
  });

  it('retires a published version once and refuses a draft or an already retired one', async () => {
    const id = await draft(goodFields());
    expect((await act(id, 'retire')).status).toBe(409);
    await act(id, 'publish');
    const retired = await act(id, 'retire');
    expect(retired.status).toBe(200);
    expect(retired.body.status).toBe('RETIRED');
    const again = await act(id, 'retire');
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PRIVACY_TEMPLATE_VERSION_NOT_PUBLISHED');
  });

  it('keeps one template per legal entity and customer type and numbers versions per template', async () => {
    await upload(buildFixturePdf(goodFields()));
    const company = await upload(buildFixturePdf(goodFields()), adminA, {
      customerType: 'COMPANY',
    });
    expect(company.body.versionNumber).toBe(1);
    const next = await upload(buildFixturePdf(goodFields()));
    expect(next.body.versionNumber).toBe(2);
    const list = await request(app.getHttpServer())
      .get(route)
      .set('Authorization', adminA);
    expect(
      list.body.data
        .map((t: { customerType: string }) => t.customerType)
        .sort(),
    ).toEqual(['COMPANY', 'PRIVATE']);
  });

  it('rejects an invalid manifest and a bad upload with a field', async () => {
    const created = await upload(buildFixturePdf(goodFields()));
    const id = created.body.id as string;
    const entry = consentManifest()[0];
    const cases: Array<[Record<string, unknown>[], string]> = [
      [[{ ...entry, channel: undefined }], CONSENT_FIELD],
      [[entry, { ...entry, pdfField: 'other' }], 'other'],
      [[entry, entry], CONSENT_FIELD],
      [[{ ...entry, kind: 'PREFILL' }], CONSENT_FIELD],
    ];
    for (const [fieldManifest, field] of cases) {
      const res = await patch(id, { fieldManifest });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PRIVACY_TEMPLATE_MANIFEST_INVALID');
      expect(res.body.message).toContain(field);
    }
    const notPdf = await upload(Buffer.from('hello'));
    expect(notPdf.status).toBe(400);
    expect(notPdf.body.code).toBe('PRIVACY_TEMPLATE_PDF_INVALID');
    const broken = await upload(Buffer.from('%PDF-1.7\nnot really'));
    expect(broken.body.code).toBe('PRIVACY_TEMPLATE_PDF_INVALID');
    const missing = await request(app.getHttpServer())
      .post(`${route}/versions`)
      .set('Authorization', adminA)
      .field('legalEntityId', entityA)
      .field('customerType', 'PRIVATE')
      .field('noticeTextVersion', '1')
      .field('consentTextVersion', '1');
    expect(missing.body.code).toBe('PRIVACY_TEMPLATE_PDF_REQUIRED');
    const unknown = await request(app.getHttpServer())
      .post(`${route}/versions`)
      .set('Authorization', adminA)
      .field('legalEntityId', '5f1c4d52-8d2a-4a3b-9a55-0d1d3f6a7b01')
      .field('customerType', 'PRIVATE')
      .field('noticeTextVersion', '1')
      .field('consentTextVersion', '1')
      .attach('file', buildFixturePdf(goodFields()), 'dse.pdf');
    expect(unknown.body.code).toBe('PRIVACY_TEMPLATE_LEGAL_ENTITY_UNKNOWN');
  });

  it.each(['SALES', 'TECH', 'ACCOUNTING'])(
    'WHEN %s calls the template routes THEN 403',
    async (role) => {
      const bearer = roleBearers.find(([name]) => name === role)![1];
      const id = await draft(goodFields());
      const calls = [
        () => request(app.getHttpServer()).get(route),
        () => request(app.getHttpServer()).post(`${route}/versions`),
        () =>
          request(app.getHttpServer())
            .patch(`${route}/versions/${id}`)
            .send({}),
        () =>
          request(app.getHttpServer()).post(`${route}/versions/${id}/validate`),
        () =>
          request(app.getHttpServer()).post(`${route}/versions/${id}/publish`),
        () =>
          request(app.getHttpServer()).post(`${route}/versions/${id}/retire`),
      ];
      for (const call of calls) {
        const res = await call().set('Authorization', bearer);
        expect(res.status).toBe(403);
      }
      const stored =
        await prisma.privacyDeclarationTemplateVersion.findFirstOrThrow({
          where: { id },
        });
      expect(stored.status).toBe('DRAFT');
    },
  );

  it('keeps templates of one tenant invisible and untouchable for another tenant', async () => {
    const id = await draft(goodFields());
    const list = await request(app.getHttpServer())
      .get(route)
      .set('Authorization', ownerB);
    expect(list.body.data).toEqual([]);
    for (const action of ['validate', 'publish', 'retire'] as const) {
      expect((await act(id, action, ownerB)).status).toBe(404);
    }
    expect((await patch(id, { requiresResign: true }, ownerB)).status).toBe(
      404,
    );
    const foreignEntity = await upload(buildFixturePdf(goodFields()), ownerB);
    expect(foreignEntity.body.code).toBe(
      'PRIVACY_TEMPLATE_LEGAL_ENTITY_UNKNOWN',
    );
  });

  it('writes audit entries with the hash but without the PDF bytes', async () => {
    const id = await draft(goodFields());
    await act(id, 'publish');
    const rows = await prisma.auditLog.findMany({
      where: { tenant_id: tenantA.tenantId, entity_id: id },
    });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const text = JSON.stringify(rows);
    expect(text).toContain('pdf_sha256');
    expect(text).not.toContain('pdf_bytes');
    expect(text).not.toContain(NOTICE_TEXT);
  });
});
