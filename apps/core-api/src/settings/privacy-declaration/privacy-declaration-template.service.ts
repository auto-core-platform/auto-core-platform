import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  PrivacyTemplateVersionStatus,
  type PrivacyDeclarationTemplate,
  type PrivacyDeclarationTemplateVersion,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../../permissions/customer-read-access.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { resolveAutosignActorUserId } from '../autosign/autosign-actor.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { recordSettingsAudit } from '../settings-audit.js';
import type {
  PrivacyCheckResultDto,
  PrivacyManifestEntryDto,
  PrivacyTemplateDto,
  PrivacyTemplateListResponseDto,
  PrivacyTemplateVersionDto,
  UpdatePrivacyTemplateVersionDto,
  UploadPrivacyTemplateVersionDto,
} from './privacy-declaration-template.dto.js';
import {
  assertManifestShape,
  ManifestShapeError,
  readManifest,
  type ManifestEntry,
} from './privacy-declaration-manifest.js';
import {
  inspectPrivacyPdf,
  PrivacyPdfError,
  type PdfField,
} from './privacy-declaration-pdf-inspector.js';
import {
  checkPrivacyTemplate,
  type PrivacyCheckIssue,
} from './privacy-declaration-validator.js';

export const PRIVACY_TEMPLATE_AUDIT_ENTITY_TYPE =
  'PrivacyDeclarationTemplateVersion';
export const PRIVACY_TEMPLATE_AUDIT_SOURCE = 'privacy-declaration-templates';

const DENIED_MESSAGE =
  'Only tenant owners and admins can manage privacy declarations.';

type VersionRow = PrivacyDeclarationTemplateVersion;
type TemplateRow = PrivacyDeclarationTemplate & {
  legal_entity: { name: string };
  versions: VersionRow[];
};
type Tx = Prisma.TransactionClient;

const PDF_ERROR_MESSAGE: Record<PrivacyPdfError['reason'], string> = {
  NOT_PDF: 'The file is not a PDF.',
  TOO_LARGE: 'The PDF is larger than 2 MB.',
  UNREADABLE: 'The PDF cannot be read.',
  ENCRYPTED: 'Encrypted PDFs are not accepted.',
  TOO_MANY_PAGES: 'The PDF has more than 20 pages.',
};

/** Stored check result: snake_case JSON next to the version, never part of the PDF hash. */
type StoredCheck = {
  ok: boolean;
  checked_at: string;
  issues: PrivacyCheckIssue[];
  fields: PdfField[];
};

function toManifestDto(entry: ManifestEntry): PrivacyManifestEntryDto {
  return {
    pdfField: entry.pdf_field,
    kind: entry.kind,
    ...(entry.purpose ? { purpose: entry.purpose } : {}),
    ...(entry.channel ? { channel: entry.channel } : {}),
    required: entry.required,
    textSnapshot: entry.text_snapshot,
  };
}

function toManifestEntry(dto: PrivacyManifestEntryDto): ManifestEntry {
  return {
    pdf_field: dto.pdfField,
    kind: dto.kind,
    ...(dto.purpose ? { purpose: dto.purpose } : {}),
    ...(dto.channel ? { channel: dto.channel } : {}),
    required: dto.required,
    text_snapshot: dto.textSnapshot,
  };
}

function readCheck(
  value: Prisma.JsonValue | null,
): PrivacyCheckResultDto | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const stored = value as unknown as StoredCheck;
  return {
    ok: stored.ok === true,
    checkedAt: stored.checked_at,
    issues: stored.issues ?? [],
    fields: stored.fields ?? [],
  };
}

function toVersionDto(row: VersionRow): PrivacyTemplateVersionDto {
  const iso = (value: Date | null) => value?.toISOString() ?? null;
  return {
    id: row.id,
    templateId: row.template_id,
    versionNumber: row.version_number,
    status: row.status,
    requiresResign: row.requires_resign,
    noticeTextVersion: row.notice_text_version,
    consentTextVersion: row.consent_text_version,
    pdfFileName: row.pdf_file_name,
    pdfSizeBytes: row.pdf_size_bytes,
    pdfSha256: row.pdf_sha256,
    fieldManifest: readManifest(row.field_manifest).map(toManifestDto),
    check: readCheck(row.validation_result),
    publishedAt: iso(row.published_at),
    retiredAt: iso(row.retired_at),
    createdAt: row.created_at.toISOString(),
  };
}

function toTemplateDto(row: TemplateRow): PrivacyTemplateDto {
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityName: row.legal_entity.name,
    customerType: row.customer_type,
    versions: row.versions.map(toVersionDto),
  };
}

/** Audit view of a version: ids, texts versions and the hash, never the PDF bytes. */
function auditSnapshot(row: VersionRow) {
  return {
    template_id: row.template_id,
    version_number: row.version_number,
    status: row.status,
    requires_resign: row.requires_resign,
    notice_text_version: row.notice_text_version,
    consent_text_version: row.consent_text_version,
    pdf_file_name: row.pdf_file_name,
    pdf_sha256: row.pdf_sha256,
    published_at: row.published_at?.toISOString() ?? null,
    retired_at: row.retired_at?.toISOString() ?? null,
  };
}

function locked(row: VersionRow): ConflictException {
  return new ConflictException({
    code: 'PRIVACY_TEMPLATE_VERSION_LOCKED',
    message: `Version ${row.version_number} is ${row.status} and cannot be changed.`,
  });
}

async function readPdf(bytes: Buffer): Promise<PdfField[]> {
  try {
    return await inspectPrivacyPdf(bytes);
  } catch (error) {
    if (error instanceof PrivacyPdfError) {
      throw new BadRequestException({
        code: 'PRIVACY_TEMPLATE_PDF_INVALID',
        message: PDF_ERROR_MESSAGE[error.reason],
        field: 'file',
      });
    }
    throw error;
  }
}

function buildCheck(
  fields: PdfField[],
  manifest: readonly ManifestEntry[],
  now: Date,
): StoredCheck {
  const issues = checkPrivacyTemplate(fields, manifest);
  return {
    ok: issues.length === 0,
    checked_at: now.toISOString(),
    issues,
    fields,
  };
}

/**
 * Versioned privacy declaration per legal entity and customer type (ADR-0049 §6.1, §6.2). DRAFT is editable; a
 * published version never changes: the service answers 409 and a database trigger backs it up.
 */
@Injectable()
export class PrivacyDeclarationTemplateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async list(): Promise<PrivacyTemplateListResponseDto> {
    const tenantId = await this.tenantId();
    const rows = await this.prisma.privacyDeclarationTemplate.findMany({
      where: { tenant_id: tenantId },
      include: {
        legal_entity: { select: { name: true } },
        versions: {
          // Never select pdf_bytes for a list.
          omit: { pdf_bytes: true },
          orderBy: { version_number: 'desc' },
        },
      },
      orderBy: [{ legal_entity_id: 'asc' }, { customer_type: 'asc' }],
    });
    return {
      data: rows.map((row) => toTemplateDto(row as unknown as TemplateRow)),
    };
  }

  async upload(
    dto: UploadPrivacyTemplateVersionDto,
    file: { buffer: Buffer; originalname: string } | undefined,
  ): Promise<PrivacyTemplateVersionDto> {
    if (!file?.buffer?.length) {
      throw new BadRequestException({
        code: 'PRIVACY_TEMPLATE_PDF_REQUIRED',
        message: 'Upload a PDF file.',
        field: 'file',
      });
    }
    const tenantId = await this.tenantId();
    const actorUserId = await this.actorUserId(tenantId);
    const fields = await readPdf(file.buffer);
    const entity = await this.prisma.legalEntity.findFirst({
      where: { id: dto.legalEntityId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!entity) {
      throw new BadRequestException({
        code: 'PRIVACY_TEMPLATE_LEGAL_ENTITY_UNKNOWN',
        message: 'The legal entity does not exist.',
        field: 'legalEntityId',
      });
    }
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      const template = await tx.privacyDeclarationTemplate.upsert({
        where: {
          tenant_id_legal_entity_id_customer_type: {
            tenant_id: tenantId,
            legal_entity_id: dto.legalEntityId,
            customer_type: dto.customerType,
          },
        },
        create: {
          tenant_id: tenantId,
          legal_entity_id: dto.legalEntityId,
          customer_type: dto.customerType,
        },
        update: {},
      });
      const last = await tx.privacyDeclarationTemplateVersion.aggregate({
        where: { tenant_id: tenantId, template_id: template.id },
        _max: { version_number: true },
      });
      const created = await tx.privacyDeclarationTemplateVersion.create({
        data: {
          tenant_id: tenantId,
          template_id: template.id,
          version_number: (last._max.version_number ?? 0) + 1,
          requires_resign: dto.requiresResign ?? false,
          notice_text_version: dto.noticeTextVersion,
          consent_text_version: dto.consentTextVersion,
          pdf_file_name: file.originalname.slice(0, 200),
          pdf_size_bytes: file.buffer.length,
          pdf_sha256: createHash('sha256').update(file.buffer).digest('hex'),
          pdf_bytes: Uint8Array.from(file.buffer),
          validation_result: buildCheck(fields, [], now),
          created_by_user_id: actorUserId,
        },
        omit: { pdf_bytes: true },
      });
      await this.recordAudit(
        tx,
        created.id,
        actorUserId,
        AuditLogAction.CREATE,
        {
          after: auditSnapshot(created as VersionRow),
        },
      );
      return created;
    });
    return toVersionDto(row as VersionRow);
  }

  async update(
    id: string,
    dto: UpdatePrivacyTemplateVersionDto,
  ): Promise<PrivacyTemplateVersionDto> {
    const { tenantId, actorUserId, existing } = await this.open(id);
    if (existing.status !== PrivacyTemplateVersionStatus.DRAFT) {
      throw locked(existing);
    }
    const manifest = dto.fieldManifest
      ? this.shapedManifest(dto.fieldManifest)
      : readManifest(existing.field_manifest);
    const check = buildCheck(
      await readPdf(Buffer.from(existing.pdf_bytes)),
      manifest,
      new Date(),
    );
    const data: Prisma.PrivacyDeclarationTemplateVersionUncheckedUpdateManyInput =
      {
        ...(dto.noticeTextVersion !== undefined
          ? { notice_text_version: dto.noticeTextVersion }
          : {}),
        ...(dto.consentTextVersion !== undefined
          ? { consent_text_version: dto.consentTextVersion }
          : {}),
        ...(dto.requiresResign !== undefined
          ? { requires_resign: dto.requiresResign }
          : {}),
        field_manifest: manifest,
        validation_result: check,
      };
    const row = await this.prisma.$transaction(async (tx) => {
      await this.updateDraft(tx, tenantId, existing, data);
      const updated = await this.reload(tx, tenantId, id);
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: auditSnapshot(existing),
        after: auditSnapshot(updated as VersionRow),
      });
      return updated;
    });
    return toVersionDto(row as VersionRow);
  }

  async validate(id: string): Promise<PrivacyTemplateVersionDto> {
    const tenantId = await this.tenantId();
    const existing = await this.find(tenantId, id);
    const check = buildCheck(
      await readPdf(Buffer.from(existing.pdf_bytes)),
      readManifest(existing.field_manifest),
      new Date(),
    );
    if (existing.status === PrivacyTemplateVersionStatus.DRAFT) {
      await this.storeCheck(tenantId, id, check);
    }
    const row = await this.reload(this.prisma, tenantId, id);
    return {
      ...toVersionDto(row as VersionRow),
      check: readCheck(check),
    };
  }

  async publish(id: string): Promise<PrivacyTemplateVersionDto> {
    const { tenantId, actorUserId, existing } = await this.open(id);
    if (existing.status !== PrivacyTemplateVersionStatus.DRAFT) {
      throw locked(existing);
    }
    const now = new Date();
    const check = buildCheck(
      await readPdf(Buffer.from(existing.pdf_bytes)),
      readManifest(existing.field_manifest),
      now,
    );
    if (!check.ok) {
      await this.storeCheck(tenantId, id, check);
      const first = check.issues[0];
      throw new UnprocessableEntityException({
        code: 'PRIVACY_TEMPLATE_INVALID',
        message: `Field ${first.field}: ${first.message}`,
        field: first.field,
        issues: check.issues,
      });
    }
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const previous = await tx.privacyDeclarationTemplateVersion.findMany({
          where: {
            tenant_id: tenantId,
            template_id: existing.template_id,
            status: PrivacyTemplateVersionStatus.PUBLISHED,
          },
          omit: { pdf_bytes: true },
        });
        for (const old of previous) {
          await tx.privacyDeclarationTemplateVersion.update({
            where: { tenant_id_id: { tenant_id: tenantId, id: old.id } },
            data: {
              status: PrivacyTemplateVersionStatus.RETIRED,
              retired_at: now,
            },
          });
          await this.recordAudit(
            tx,
            old.id,
            actorUserId,
            AuditLogAction.UPDATE,
            {
              before: auditSnapshot(old as VersionRow),
              after: auditSnapshot({
                ...(old as VersionRow),
                status: PrivacyTemplateVersionStatus.RETIRED,
                retired_at: now,
              }),
            },
          );
        }
        await this.updateDraft(
          tx,
          tenantId,
          existing,
          {
            status: PrivacyTemplateVersionStatus.PUBLISHED,
            published_at: now,
            published_by_user_id: actorUserId,
            validation_result: check,
          },
          existing.updated_at,
        );
        const published = await this.reload(tx, tenantId, id);
        await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
          before: auditSnapshot(existing),
          after: auditSnapshot(published as VersionRow),
        });
        return published;
      });
      return toVersionDto(row as VersionRow);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'PRIVACY_TEMPLATE_PUBLISH_CONFLICT',
          message: 'The template changed at the same time. Reload.',
        });
      }
      throw error;
    }
  }

  async retire(id: string): Promise<PrivacyTemplateVersionDto> {
    const { tenantId, actorUserId, existing } = await this.open(id);
    if (existing.status !== PrivacyTemplateVersionStatus.PUBLISHED) {
      throw new ConflictException({
        code: 'PRIVACY_TEMPLATE_VERSION_NOT_PUBLISHED',
        message: 'Only a published version can be retired.',
      });
    }
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.privacyDeclarationTemplateVersion.updateMany({
        where: {
          tenant_id: tenantId,
          id,
          status: PrivacyTemplateVersionStatus.PUBLISHED,
        },
        data: { status: PrivacyTemplateVersionStatus.RETIRED, retired_at: now },
      });
      if (changed.count !== 1) {
        throw locked(existing);
      }
      const retired = await this.reload(tx, tenantId, id);
      await this.recordAudit(tx, id, actorUserId, AuditLogAction.UPDATE, {
        before: auditSnapshot(existing),
        after: auditSnapshot(retired as VersionRow),
      });
      return retired;
    });
    return toVersionDto(row as VersionRow);
  }

  private shapedManifest(entries: PrivacyManifestEntryDto[]): ManifestEntry[] {
    const manifest = entries.map(toManifestEntry);
    try {
      assertManifestShape(manifest);
    } catch (error) {
      if (error instanceof ManifestShapeError) {
        throw new BadRequestException({
          code: 'PRIVACY_TEMPLATE_MANIFEST_INVALID',
          message: `Field ${error.field}: ${error.message}`,
          field: error.field,
        });
      }
      throw error;
    }
    return manifest;
  }

  /** Writes a DRAFT only: a version that left DRAFT in the meantime answers 409 instead of being changed. */
  private async updateDraft(
    tx: Tx,
    tenantId: string,
    existing: VersionRow,
    data: Prisma.PrivacyDeclarationTemplateVersionUncheckedUpdateManyInput,
    expectedUpdatedAt?: Date,
  ): Promise<void> {
    const changed = await tx.privacyDeclarationTemplateVersion.updateMany({
      where: {
        tenant_id: tenantId,
        id: existing.id,
        status: PrivacyTemplateVersionStatus.DRAFT,
        ...(expectedUpdatedAt ? { updated_at: expectedUpdatedAt } : {}),
      },
      data,
    });
    if (changed.count !== 1) {
      if (expectedUpdatedAt) {
        throw new ConflictException({
          code: 'PRIVACY_TEMPLATE_PUBLISH_CONFLICT',
          message: 'The version changed after the check. Reload.',
        });
      }
      throw locked(existing);
    }
  }

  private reload(db: Tx | PrismaService, tenantId: string, id: string) {
    return db.privacyDeclarationTemplateVersion.findFirstOrThrow({
      where: { tenant_id: tenantId, id },
      omit: { pdf_bytes: true },
    });
  }

  private async find(tenantId: string, id: string): Promise<VersionRow> {
    const row = await this.prisma.privacyDeclarationTemplateVersion.findFirst({
      where: { tenant_id: tenantId, id },
    });
    if (!row) {
      throw new NotFoundException('Privacy declaration version not found.');
    }
    return row;
  }

  /** Managing a privacy declaration also needs customer.consent.record (ticket AUT-2732; custom roles included). */
  private async tenantId(): Promise<string> {
    const allowed = await callerHoldsPermission(
      this.tenantContext,
      this.permissionResolver,
      'customer.consent.record',
    );
    if (!allowed) {
      throw new ForbiddenException(DENIED_MESSAGE);
    }
    return this.tenantContext.getTenantId();
  }

  private actorUserId(tenantId: string): Promise<string> {
    return resolveAutosignActorUserId(
      this.prisma,
      this.tenantContext,
      tenantId,
      DENIED_MESSAGE,
    );
  }

  /** Tenant, acting member and the version of a write, in one step. */
  private async open(id: string) {
    const tenantId = await this.tenantId();
    const actorUserId = await this.actorUserId(tenantId);
    return { tenantId, actorUserId, existing: await this.find(tenantId, id) };
  }

  /** Keeps the latest check on a draft; a version that left DRAFT is not touched. */
  private async storeCheck(
    tenantId: string,
    id: string,
    check: StoredCheck,
  ): Promise<void> {
    await this.prisma.privacyDeclarationTemplateVersion.updateMany({
      where: {
        tenant_id: tenantId,
        id,
        status: PrivacyTemplateVersionStatus.DRAFT,
      },
      data: { validation_result: check },
    });
  }

  private recordAudit(
    tx: Tx,
    entityId: string,
    actorUserId: string,
    action: AuditLogAction,
    payload: { before?: object; after?: object },
  ) {
    return recordSettingsAudit(
      this.audit,
      tx,
      {
        entityType: PRIVACY_TEMPLATE_AUDIT_ENTITY_TYPE,
        source: PRIVACY_TEMPLATE_AUDIT_SOURCE,
      },
      { entityId, actorUserId, action, ...payload },
    );
  }
}
