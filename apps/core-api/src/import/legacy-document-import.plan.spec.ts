import { describe, expect, it } from 'vitest';
import { ImportEntityType, ImportRowAction } from '@prisma/client';
import {
  LEGACY_DOC_MAPPING,
  LEGACY_LINE_MAPPING,
  legacyDocRecord,
  legacyLineRecord,
} from './legacy-document-import.fixture.js';
import { normalizeLegacyDocumentRow } from './legacy-document-import.logic.js';
import {
  planLegacyDocumentRow,
  planLegacyLineRow,
  type LegacyExistingDocument,
  type LegacyPlanContext,
} from './legacy-document-import.plan.js';

function context(
  overrides: Partial<LegacyPlanContext> = {},
): LegacyPlanContext {
  return {
    entityType: ImportEntityType.LEGACY_INVOICE,
    documents: new Map(),
    customerIds: new Map([['C001', 'cust-1']]),
    vehicleIds: new Map([['V001', 'veh-1']]),
    sites: new Map([['S1', { id: 'site-1', legal_entity_id: 'le-1' }]]),
    soleLegalEntityId: null,
    correctedInvoices: new Map(),
    seenExternalIds: new Map(),
    seenLineKeys: new Map(),
    ...overrides,
  };
}

const planDoc = (o: Record<string, string>, ctx: LegacyPlanContext) =>
  planLegacyDocumentRow(2, legacyDocRecord(o), LEGACY_DOC_MAPPING, ctx);
const planLine = (o: Record<string, string>, ctx: LegacyPlanContext) =>
  planLegacyLineRow(2, legacyLineRecord(o), LEGACY_LINE_MAPPING, ctx);

describe('planLegacyDocumentRow negative totals (AUT-4310)', () => {
  const negative = {
    net_total: '-100.00',
    vat_total: '-20.00',
    gross_total: '-120.00',
    vat_breakdown:
      '[{"tax_code":"VAT20","vat_rate":"20.00","vat_note":null,"net":"-100.00","vat":"-20.00","gross":"-120.00"}]',
  };

  it.each([
    [ImportEntityType.LEGACY_INVOICE, 'INVOICE'],
    [ImportEntityType.LEGACY_INVOICE, 'CREDIT_MEMO'],
    [ImportEntityType.LEGACY_SERVICE_ORDER, 'SERVICE_ORDER'],
    [ImportEntityType.LEGACY_SERVICE_ORDER, 'QUOTE'],
    [ImportEntityType.LEGACY_SERVICE_ORDER, 'WARRANTY_CLAIM'],
    [ImportEntityType.LEGACY_SERVICE_ORDER, 'SERVICE_CONTRACT'],
    [ImportEntityType.LEGACY_SERVICE_ORDER, 'TYRE_ORDER'],
  ] as const)(
    '%s warns, not errors, for a negative %s',
    (entityType, doc_type) => {
      const result = planDoc(
        { doc_type, ...negative },
        context({ entityType }),
      );
      expect(result.action).toBe(ImportRowAction.CREATE);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([
        {
          code: 'IMPORT_LEGACY_NEGATIVE_TOTAL',
          message: `Negative net_total, vat_total, gross_total is unusual for ${doc_type}; imported as stated`,
          field: 'net_total',
        },
      ]);
      expect(result.normalized).toMatchObject({ gross_total: '-120.00' });
    },
  );

  it('names only the negative column', () => {
    const result = planDoc(
      {
        net_total: '100.00',
        vat_total: '-20.00',
        gross_total: '80.00',
        vat_breakdown:
          '[{"tax_code":"VAT20","vat_rate":"20.00","vat_note":null,"net":"100.00","vat":"-20.00","gross":"80.00"}]',
      },
      context(),
    );
    expect(result.warnings.map((w) => [w.field, w.message])).toEqual([
      [
        'vat_total',
        'Negative vat_total is unusual for INVOICE; imported as stated',
      ],
    ]);
  });
});

describe('planLegacyDocumentRow', () => {
  it('creates a linked document', () => {
    const result = planDoc({}, context());
    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.warnings).toEqual([]);
    expect(result.normalized).toMatchObject({
      customer_id: 'cust-1',
      vehicle_id: 'veh-1',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
    });
  });

  it('stores unknown references unlinked with warnings', () => {
    const result = planDoc(
      {
        customer_external_id: 'C999',
        vehicle_external_id: 'V999',
        site_code: 'S9',
      },
      context(),
    );
    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.warnings.map((w) => w.code).sort()).toEqual([
      'IMPORT_UNKNOWN_CUSTOMER',
      'IMPORT_UNKNOWN_LEGAL_ENTITY',
      'IMPORT_UNKNOWN_SITE',
      'IMPORT_UNKNOWN_VEHICLE',
    ]);
    expect(result.normalized).toMatchObject({
      customer_id: null,
      vehicle_id: null,
      site_id: null,
    });
  });

  it('falls back to the sole legal entity', () => {
    const result = planDoc(
      { site_code: '' },
      context({ soleLegalEntityId: 'le-sole' }),
    );
    expect(result.normalized).toMatchObject({ legal_entity_id: 'le-sole' });
  });

  it('rejects a document type of the other import type', () => {
    const result = planDoc({ doc_type: 'SERVICE_ORDER' }, context());
    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors[0].field).toBe('doc_type');
  });

  it('rejects a duplicate external id in the file', () => {
    const ctx = context();
    planDoc({}, ctx);
    expect(planDoc({}, ctx).action).toBe(ImportRowAction.ERROR);
  });

  it('skips an unchanged re-run and reports a changed row as conflict', () => {
    const { row } = normalizeLegacyDocumentRow(
      legacyDocRecord(),
      LEGACY_DOC_MAPPING,
    );
    const existing: LegacyExistingDocument = {
      id: 'doc-1',
      payload_sha256: row!.payload_sha256,
      detail_level: 'LINES',
      lines: [],
    };
    const documents = new Map([['H001', existing]]);
    expect(planDoc({}, context({ documents })).action).toBe(
      ImportRowAction.SKIP,
    );
    const changed = planDoc({ doc_no: 'OLD-999' }, context({ documents }));
    expect(changed.action).toBe(ImportRowAction.ERROR);
    expect(changed.errors[0].code).toBe('IMPORT_EVIDENCE_IMMUTABLE');
    expect(changed.entity_id).toBe('doc-1');
  });
});

describe('planLegacyLineRow', () => {
  const parent = (over: Partial<LegacyExistingDocument> = {}) =>
    new Map([
      [
        'H001',
        {
          id: 'doc-1',
          payload_sha256: 'x',
          detail_level: 'LINES',
          lines: [],
          ...over,
        },
      ],
    ]);

  it('creates a line for an imported parent', () => {
    const result = planLine({}, context({ documents: parent() }));
    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.normalized).toMatchObject({ legacy_document_id: 'doc-1' });
  });

  it('rejects an unknown parent and lines of a SUMMARY document', () => {
    expect(planLine({}, context()).action).toBe(ImportRowAction.ERROR);
    expect(
      planLine({}, context({ documents: parent({ detail_level: 'SUMMARY' }) }))
        .action,
    ).toBe(ImportRowAction.ERROR);
  });

  it('rejects a duplicate line_no for the same document', () => {
    const ctx = context({ documents: parent() });
    planLine({}, ctx);
    expect(planLine({ external_id: 'HL002' }, ctx).action).toBe(
      ImportRowAction.ERROR,
    );
  });

  it('skips an identical line and conflicts on changed or extra lines', () => {
    const ctx = context({ documents: parent() });
    const created = planLine({}, ctx);
    const sha = (created.normalized as { payload_sha256: string })
      .payload_sha256;
    const documents = parent({ lines: [{ line_no: 1, payload_sha256: sha }] });
    expect(planLine({}, context({ documents })).action).toBe(
      ImportRowAction.SKIP,
    );
    expect(
      planLine({ description: 'Other' }, context({ documents })).errors[0].code,
    ).toBe('IMPORT_EVIDENCE_IMMUTABLE');
    expect(
      planLine({ line_no: '2', external_id: 'HL2' }, context({ documents }))
        .errors[0].code,
    ).toBe('IMPORT_EVIDENCE_IMMUTABLE');
  });
});

describe('corrected invoice number (AUT-4371)', () => {
  const plan = (matches: string[]) =>
    planLegacyDocumentRow(
      2,
      legacyDocRecord({
        doc_type: 'CREDIT_MEMO',
        corrected_doc_no: 'OLD-001',
      }),
      { ...LEGACY_DOC_MAPPING, corrected_doc_no: 'corrected_doc_no' },
      context({
        correctedInvoices: new Map(
          matches.length ? [['["seller-a","OLD-001"]', new Set(matches)]] : [],
        ),
      }),
    );
  const codes = (matches: string[]) =>
    plan(matches)
      .warnings.map((w) => w.code)
      .filter((code) => code.includes('CORRECTED'));

  it.each([
    [[], ['IMPORT_UNKNOWN_CORRECTED_DOCUMENT']],
    [['H1'], []],
    [['H1', 'H2'], ['IMPORT_AMBIGUOUS_CORRECTED_DOCUMENT']],
  ])('with invoices %j warns %j and still imports', (matches, expected) => {
    expect(codes(matches)).toEqual(expected);
    expect(plan(matches).action).toBe('CREATE');
    expect(plan(matches).normalized).toMatchObject({
      corrected_doc_no: 'OLD-001',
    });
  });
});
