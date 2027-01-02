import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  loadLegacyCorrectionLinks,
  type LegacyLinkSource,
} from './legacy-document-links.js';

const memo: LegacyLinkSource = {
  tenant_id: 't1',
  source_system: 'src',
  legal_entity_id: 'le-1',
  doc_type: 'CREDIT_MEMO',
  doc_no: 'CM-1',
  corrected_doc_no: 'OLD-001',
  payload_json: { legal_entity_code: 'seller-a' },
};
const invoice: LegacyLinkSource = {
  ...memo,
  doc_type: 'INVOICE',
  doc_no: 'OLD-001',
  corrected_doc_no: null,
};
const link = (id: string) => ({ id, doc_no: id });

function build(...results: unknown[][]) {
  const findMany = vi.fn();
  results.forEach((rows) => findMany.mockResolvedValueOnce(rows));
  return {
    findMany,
    prisma: { legacyDocument: { findMany } } as unknown as PrismaService,
  };
}

const scope = {
  tenant_id: 't1',
  source_system: 'src',
  payload_json: { path: ['legal_entity_code'], equals: 'seller-a' },
};

describe('loadLegacyCorrectionLinks (AUT-4371)', () => {
  it('links the credit memo to the invoice of the same company and source', async () => {
    const { prisma, findMany } = build([link('inv')]);
    expect(await loadLegacyCorrectionLinks(prisma, memo)).toEqual({
      corrected_document: link('inv'),
      credited_by: [],
    });
    expect(findMany.mock.calls[0][0].where).toEqual({
      ...scope,
      doc_type: 'INVOICE',
      doc_no: 'OLD-001',
    });
  });

  it.each([
    ['unknown', []],
    ['ambiguous', [link('a'), link('b')]],
  ])('keeps an %s number unlinked', async (_name, rows) => {
    const { prisma } = build(rows);
    expect(
      (await loadLegacyCorrectionLinks(prisma, memo)).corrected_document,
    ).toBeNull();
  });

  it('lists the credit memos of the invoice', async () => {
    const { prisma, findMany } = build(
      [link('inv')],
      [link('cm1'), link('cm2')],
    );
    expect(
      (await loadLegacyCorrectionLinks(prisma, invoice)).credited_by,
    ).toEqual([link('cm1'), link('cm2')]);
    expect(findMany.mock.calls[1][0].where).toEqual({
      ...scope,
      doc_type: 'CREDIT_MEMO',
      corrected_doc_no: 'OLD-001',
    });
  });

  it('claims no credit for an invoice whose number is used twice', async () => {
    const { prisma, findMany } = build([link('a'), link('b')]);
    expect(
      (await loadLegacyCorrectionLinks(prisma, invoice)).credited_by,
    ).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('compares the legal entity only for a document without a company code', async () => {
    const { prisma, findMany } = build([]);
    await loadLegacyCorrectionLinks(prisma, { ...memo, payload_json: {} });
    expect(findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      source_system: 'src',
      legal_entity_id: 'le-1',
      doc_type: 'INVOICE',
      doc_no: 'OLD-001',
    });
  });

  it('reads nothing for other document types', async () => {
    const { prisma, findMany } = build();
    await loadLegacyCorrectionLinks(prisma, { ...memo, doc_type: 'QUOTE' });
    expect(findMany).not.toHaveBeenCalled();
  });
});
