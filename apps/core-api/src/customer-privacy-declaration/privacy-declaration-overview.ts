import type { Customer, SignatureRequest } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  PrivacyDeclarationControllerStateDto,
  PrivacyDeclarationFieldOutcomeDto,
  PrivacyDeclarationRequestDto,
  PrivacyDeclarationsResponseDto,
  PrivacyNoticeReceiptDto,
  PrivacyPaperVersionDto,
} from './customer-privacy-declaration.dto.js';
import { consentEntries } from './customer-privacy-paper.helpers.js';

const KIND = 'CUSTOMER_PRIVACY_DECLARATION' as const;
const MAX_RECEIPTS = 50;
const MAX_REQUESTS = 20;

export function toPrivacyDeclarationRequestDto(
  request: SignatureRequest,
): PrivacyDeclarationRequestDto {
  return {
    id: request.id,
    status: request.status,
    channel: request.channel,
    templateVersionId: request.privacy_template_version_id,
    createdAt: request.created_at.toISOString(),
    sentAt: request.sent_at?.toISOString() ?? null,
    signedAt: request.signed_at?.toISOString() ?? null,
    cancelReason: request.cancel_reason,
    errorType: request.last_error_type,
    integrityAlert: request.integrity_alert_at !== null,
  };
}

/** The per-field outcomes stored in a receipt's evidence; anything unexpected is dropped, never trusted. */
function readFieldOutcomes(
  evidence: unknown,
): PrivacyDeclarationFieldOutcomeDto[] {
  const fields = (evidence as { fields?: unknown } | null)?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.flatMap((item): PrivacyDeclarationFieldOutcomeDto[] => {
    const row = item as Record<string, unknown> | null;
    if (
      !row ||
      typeof row.purpose !== 'string' ||
      typeof row.channel !== 'string' ||
      typeof row.outcome !== 'string'
    ) {
      return [];
    }
    return [
      {
        purpose: row.purpose as PrivacyDeclarationFieldOutcomeDto['purpose'],
        channel: row.channel as PrivacyDeclarationFieldOutcomeDto['channel'],
        outcome: row.outcome,
      },
    ];
  });
}

type ReceiptRow = {
  id: string;
  template_version_id: string;
  notice_text_version: string;
  language: string;
  supplied_at: Date;
  source: PrivacyNoticeReceiptDto['source'];
  delivery_channel: PrivacyNoticeReceiptDto['deliveryChannel'];
  signature_request_id: string | null;
  recorded_by_name: string | null;
  evidence: unknown;
  template_version: { version_number: number; template_id: string };
};

function toReceiptDto(row: ReceiptRow): PrivacyNoticeReceiptDto {
  return {
    id: row.id,
    templateVersionId: row.template_version_id,
    versionNumber: row.template_version.version_number,
    noticeTextVersion: row.notice_text_version,
    language: row.language,
    suppliedAt: row.supplied_at.toISOString(),
    source: row.source,
    deliveryChannel: row.delivery_channel,
    signatureRequestId: row.signature_request_id,
    recordedByName: row.recorded_by_name,
    fields: readFieldOutcomes(row.evidence),
  };
}

/**
 * "Neue Fassung offen" (ADR-0049 §6.5), computed and never stored: a newer, non-draft version of the receipt's own
 * template requires a new signature.
 */
async function newVersionOpen(
  prisma: PrismaService,
  tenantId: string,
  latest: ReceiptRow | undefined,
): Promise<boolean> {
  if (!latest) return false;
  const newer = await prisma.privacyDeclarationTemplateVersion.findFirst({
    where: {
      tenant_id: tenantId,
      template_id: latest.template_version.template_id,
      version_number: { gt: latest.template_version.version_number },
      status: { in: ['PUBLISHED', 'RETIRED'] },
      requires_resign: true,
    },
    select: { id: true },
  });
  return newer !== null;
}

const MAX_PAPER_VERSIONS = 20;

/** The versions a signed paper of this customer can belong to. */
async function paperVersions(
  prisma: PrismaService,
  tenantId: string,
  controllerId: string,
  customer: Customer,
): Promise<PrivacyPaperVersionDto[]> {
  const rows = await prisma.privacyDeclarationTemplateVersion.findMany({
    where: {
      tenant_id: tenantId,
      status: { in: ['PUBLISHED', 'RETIRED'] },
      template: {
        legal_entity_id: controllerId,
        customer_type: customer.type,
      },
    },
    orderBy: { version_number: 'desc' },
    take: MAX_PAPER_VERSIONS,
    select: { id: true, notice_text_version: true, field_manifest: true },
  });
  return rows.map((row) => ({
    templateVersionId: row.id,
    noticeTextVersion: row.notice_text_version,
    consents: consentEntries(row.field_manifest).map((entry) => ({
      purpose: entry.purpose,
      channel: entry.channel,
      text: entry.text_snapshot,
    })),
  }));
}

/** Whether the company signs privacy declarations with autosign at all (a paused connection still counts). */
async function usesAutosign(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
): Promise<boolean> {
  const connection = await prisma.autosignConnection.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      enabled: true,
      retired_at: null,
      enabled_kinds: { has: KIND },
    },
    select: { id: true },
  });
  return connection !== null;
}

/** Receipts, requests and the current-version state per controller legal entity (ADR-0049 §8.1). */
export async function buildPrivacyDeclarationsOverview(
  prisma: PrismaService,
  tenantId: string,
  customer: Customer,
  controllerIds: readonly string[],
): Promise<PrivacyDeclarationsResponseDto> {
  const entities = await prisma.legalEntity.findMany({
    where: {
      tenant_id: tenantId,
      is_active: true,
      id: { in: [...controllerIds] },
    },
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  });
  const controllers: PrivacyDeclarationControllerStateDto[] = [];
  for (const entity of entities) {
    const [published, receipts, requests] = await Promise.all([
      prisma.privacyDeclarationTemplateVersion.findFirst({
        where: {
          tenant_id: tenantId,
          status: 'PUBLISHED',
          template: {
            legal_entity_id: entity.id,
            customer_type: customer.type,
          },
        },
        select: {
          id: true,
          version_number: true,
          notice_text_version: true,
        },
      }),
      prisma.customerPrivacyNoticeReceipt.findMany({
        where: {
          tenant_id: tenantId,
          customer_id: customer.id,
          controller_legal_entity_id: entity.id,
        },
        orderBy: { supplied_at: 'desc' },
        take: MAX_RECEIPTS,
        include: {
          template_version: {
            select: { version_number: true, template_id: true },
          },
        },
      }),
      prisma.signatureRequest.findMany({
        where: {
          tenant_id: tenantId,
          kind: KIND,
          customer_id: customer.id,
          legal_entity_id: entity.id,
        },
        orderBy: { created_at: 'desc' },
        take: MAX_REQUESTS,
      }),
    ]);
    // Without any declaration the controller is listed only if it uses autosign: the card then says what is missing.
    const hasDeclaration = published || receipts.length || requests.length;
    if (!hasDeclaration && !(await usesAutosign(prisma, tenantId, entity.id)))
      continue;
    controllers.push({
      controllerLegalEntityId: entity.id,
      controllerName: entity.name,
      customerType: customer.type,
      currentVersion: published
        ? {
            templateVersionId: published.id,
            versionNumber: published.version_number,
            noticeTextVersion: published.notice_text_version,
          }
        : null,
      paperVersions: await paperVersions(prisma, tenantId, entity.id, customer),
      newVersionOpen: await newVersionOpen(prisma, tenantId, receipts[0]),
      receipts: receipts.map(toReceiptDto),
      requests: requests.map(toPrivacyDeclarationRequestDto),
    });
  }
  return { controllers };
}
