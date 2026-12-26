import { LegacyDocumentType, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { LegacyDocumentDetailDto } from './legacy-document.dto.js';

export type LegacyLinkSource = {
  tenant_id: string;
  source_system: string;
  legal_entity_id: string | null;
  doc_type: LegacyDocumentType;
  doc_no: string;
  corrected_doc_no: string | null;
  payload_json: unknown;
};

type Links = Pick<
  LegacyDocumentDetailDto,
  'corrected_document' | 'credited_by'
>;

const LINK = { select: { id: true, doc_no: true } } as const;

/**
 * Same tenant, source system and company. The company is the file's `legal_entity_code`, as in the dry
 * run: the resolved `legal_entity_id` depends on the row's site and can differ within one company.
 */
function sameOrigin(row: LegacyLinkSource): Prisma.LegacyDocumentWhereInput {
  const code = (row.payload_json as { legal_entity_code?: unknown } | null)
    ?.legal_entity_code;
  return {
    tenant_id: row.tenant_id,
    source_system: row.source_system,
    ...(typeof code === 'string'
      ? { payload_json: { path: ['legal_entity_code'], equals: code } }
      : { legal_entity_id: row.legal_entity_id }),
  };
}

/** The one invoice with this number; none or several is no link. */
async function invoiceByNumber(
  prisma: PrismaService,
  row: LegacyLinkSource,
  docNo: string,
) {
  const matches = await prisma.legacyDocument.findMany({
    where: {
      ...sameOrigin(row),
      doc_type: LegacyDocumentType.INVOICE,
      doc_no: docNo,
    },
    ...LINK,
    take: 2,
  });
  return matches.length === 1 ? matches[0] : null;
}

/** Resolved on every read, so an invoice imported after its credit memo is linked too. */
export async function loadLegacyCorrectionLinks(
  prisma: PrismaService,
  row: LegacyLinkSource,
): Promise<Links> {
  const links: Links = { corrected_document: null, credited_by: [] };
  if (row.doc_type === LegacyDocumentType.CREDIT_MEMO && row.corrected_doc_no) {
    links.corrected_document = await invoiceByNumber(
      prisma,
      row,
      row.corrected_doc_no,
    );
  }
  if (
    row.doc_type === LegacyDocumentType.INVOICE &&
    (await invoiceByNumber(prisma, row, row.doc_no))
  ) {
    links.credited_by = await prisma.legacyDocument.findMany({
      where: {
        ...sameOrigin(row),
        doc_type: LegacyDocumentType.CREDIT_MEMO,
        corrected_doc_no: row.doc_no,
      },
      ...LINK,
      orderBy: [{ doc_date: 'asc' }, { id: 'asc' }],
    });
  }
  return links;
}
