import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import type { AccountingExportBookingRow } from './accounting-export.types.js';
import { buildRzlAllocationRules } from './accounting-export-allocation-rules.js';
import { buildStockAdjustmentRows } from './accounting-export-booking-rows.js';
import { collectBlockersForInvoice } from './accounting-export-candidates.js';
import {
  RZL_DRAFT_EVIDENCED_CREATED_AT,
  RZL_DRAFT_EVIDENCED_DATE_FROM,
  RZL_DRAFT_EVIDENCED_DATE_TO,
  rzlDraftEvidencedProfile,
  rzlDraftEvidencedRows,
} from './fixtures/rzl-draft-evidenced.fixture.js';
import {
  RZL_GOLDEN_CREATED_AT,
  RZL_GOLDEN_DATE_FROM,
  RZL_GOLDEN_DATE_TO,
  rzlGoldenMixedRows,
  rzlGoldenProfile,
  rzlGoldenRate10Rows,
  rzlGoldenRate13Rows,
  rzlGoldenRate20Rows,
} from './fixtures/rzl-golden-scenarios.fixture.js';
import {
  RZL_SAMPLE_CREATED_AT,
  RZL_SAMPLE_DATE_FROM,
  RZL_SAMPLE_DATE_TO,
  rzlSampleProfile,
  rzlSampleRows,
} from './fixtures/rzl-sample-export.fixture.js';
import { RZL_FIBU_EURO_PUBLIC_FIELD_NAMES } from './rzl-format.constants.js';
import { serializeRzlFibuImport } from './rzl-fibu-import.serializer.js';

const SYNTHETIC_SAMPLE_SHA256 =
  '97f49ca328f7e7c4fd208fa0e2b9900969293a0bfc385a903263b814a4795b54';

const DRAFT_EVIDENCED_SHA256 =
  'a7827089b121ff486fbaa03c555dde171ce60f3b74f84b3cf115c6393289b588';

const DRAFT_EVIDENCED_GUTSCHRIFT_SHA256 =
  '6c005ea612ed42c465692dbfef24059274febd7c1aa071657fb798e2ebdfd254';

const steuercodes = { vat20: '20', vat13: '13', vat10: '10' };

function serializeSample(rows: typeof rzlSampleRows) {
  return serializeRzlFibuImport({
    profile: rzlSampleProfile,
    dateFrom: RZL_SAMPLE_DATE_FROM,
    dateTo: RZL_SAMPLE_DATE_TO,
    createdAt: RZL_SAMPLE_CREATED_AT,
    rows,
  });
}

function serializeGolden(rows: AccountingExportBookingRow[]) {
  return serializeRzlFibuImport({
    profile: rzlGoldenProfile,
    dateFrom: RZL_GOLDEN_DATE_FROM,
    dateTo: RZL_GOLDEN_DATE_TO,
    createdAt: RZL_GOLDEN_CREATED_AT,
    rows,
  });
}

function serializeDraftEvidenced(rows: typeof rzlDraftEvidencedRows) {
  return serializeRzlFibuImport({
    profile: rzlDraftEvidencedProfile,
    dateFrom: RZL_DRAFT_EVIDENCED_DATE_FROM,
    dateTo: RZL_DRAFT_EVIDENCED_DATE_TO,
    createdAt: RZL_DRAFT_EVIDENCED_CREATED_AT,
    rows,
  });
}

/** Margin-scheme invoice with one line, as a finalized v2 invoice would present it. */
function marginSchemeInvoiceFixture() {
  const allocation = {
    profileCode: 'ACP-RZL-AT-EUR-1',
    profileVersion: 3,
    sourceCategoryKey: 'vehicle_margin',
    sourceCategoryLabel: 'Vehicle margin',
    revenueAccount: '8400',
    debtorAccount: '2000',
    taxMode: 'MARGIN_SCHEME',
    taxRate: '20.00',
    taxTreatment: 'automatic',
    buKey: null,
    countryIso: 'AT',
    currency: 'EUR',
  };

  return {
    id: 'inv-margin-1',
    status: 'FINALIZED' as const,
    invoice_number: 'RE-2026-0003',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    tax_mode: 'MARGIN_SCHEME' as const,
    snapshot: {
      schema_version: 2,
      document_kind: 'INVOICE',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      currency: 'EUR',
      seller: { name: 'Seller GmbH' },
      items: [
        {
          id: 'line-margin-1',
          net: '100.00',
          tax: '0.00',
          gross: '120.00',
          accounting_allocation: allocation,
        },
      ],
      tax_breakdown: [],
      total_net: '100.00',
      total_tax: '0.00',
      total_gross: '120.00',
      snapshot_created_at: '2026-01-10T00:00:00.000Z',
      tax_mode: 'MARGIN_SCHEME',
    },
    items: [{ id: 'line-margin-1', accounting_snapshot: allocation }],
  };
}

function zeroRateInvoiceFixture() {
  const allocation = {
    profileCode: 'ACP-RZL-AT-EUR-1',
    profileVersion: 3,
    sourceCategoryKey: 'manual_line',
    sourceCategoryLabel: 'Manual invoice lines',
    revenueAccount: '8400',
    debtorAccount: '2000',
    taxMode: 'STANDARD',
    taxRate: '0.00',
    taxTreatment: 'automatic',
    buKey: null,
    countryIso: 'AT',
    currency: 'EUR',
  };

  return {
    id: 'inv-1',
    status: 'FINALIZED' as const,
    invoice_number: 'RE-2026-0001',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    tax_mode: 'STANDARD' as const,
    snapshot: {
      schema_version: 2,
      document_kind: 'INVOICE',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      currency: 'EUR',
      seller: { name: 'Seller GmbH' },
      items: [
        {
          id: 'line-zero',
          net: '50.00',
          tax: '0.00',
          gross: '50.00',
          accounting_allocation: allocation,
        },
      ],
      tax_breakdown: [],
      total_net: '50.00',
      total_tax: '0.00',
      total_gross: '50.00',
      snapshot_created_at: '2026-01-10T00:00:00.000Z',
      tax_mode: 'STANDARD',
    },
    items: [{ id: 'line-zero', accounting_snapshot: allocation }],
  };
}

describe('rzl-fibu-import golden files', () => {
  const publicEuroFields = readFileSync(
    new URL(
      './fixtures/rzl-fibu-euro-public-fields.reference.txt',
      import.meta.url,
    ),
    'utf8',
  ).trimEnd();

  const publicAusgangsrechnung = readFileSync(
    new URL(
      './fixtures/rzl-fibu-public-ausgangsrechnung.reference.txt',
      import.meta.url,
    ),
    'utf8',
  ).trimEnd();

  it('pins the official Euro-Version field order from source S1 (handbook 2.2.1)', () => {
    expect(RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.join(';')).toBe(publicEuroFields);
    expect(RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.length).toBe(41);
  });

  it('reads the handbook Ausgangsrechnung example without using the ACP serializer', () => {
    const fields = publicAusgangsrechnung.split(';');
    expect(fields[RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf('Belegkreis')]).toBe(
      'AR',
    );
    expect(
      fields[RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf('Buchungsart')],
    ).toBe('1');
    expect(
      fields[RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf('USt-Schluessel')],
    ).toBe('20');
    expect(fields[RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf('USt-Code')]).toBe(
      '2',
    );
  });

  it('pins the ACP draft column record line against a committed reference', () => {
    const columnsRef = readFileSync(
      new URL(
        './fixtures/rzl-acp-draft-columns.reference.txt',
        import.meta.url,
      ),
      'utf8',
    ).trimEnd();
    const [, columnLine] = serializeDraftEvidenced([
      rzlDraftEvidencedRows[0],
    ]).csvText.split('\r\n');

    expect(columnLine).toBe(columnsRef);
  });

  describe('synthetic sample (AUT-350 committed fixture)', () => {
    const committed = readFileSync(
      new URL('./fixtures/rzl-sample-export.csv', import.meta.url),
    );

    it('pins the committed synthetic sample byte for byte', () => {
      const result = serializeSample(rzlSampleRows);

      expect(result.bytes.equals(committed)).toBe(true);
      expect(result.sha256).toBe(SYNTHETIC_SAMPLE_SHA256);
      expect(result.rowCount).toBe(5);
    });
  });

  describe('per-rate invoice and credit (committed bytes)', () => {
    it.each([
      {
        rate: '20',
        file: 'rzl-golden-rate-20-invoice-credit.csv',
        rows: rzlGoldenRate20Rows,
        expectedSha256:
          'd9b7869f7cc10e96b8f87feac209759a10125e400db040b66d4152c17f5988c1',
      },
      {
        rate: '13',
        file: 'rzl-golden-rate-13-invoice-credit.csv',
        rows: rzlGoldenRate13Rows,
        expectedSha256:
          'c36b1307f5922f513002d20cad0df401b42f72be8ed81b08cf307924694d0a1f',
      },
      {
        rate: '10',
        file: 'rzl-golden-rate-10-invoice-credit.csv',
        rows: rzlGoldenRate10Rows,
        expectedSha256:
          '5817761d186f6cf84f84bd40845e9384760a85c21fc7c5f498873107c6a53a18',
      },
    ])(
      'pins the $rate % standard invoice and mirrored credit',
      ({ file, rows, expectedSha256 }) => {
        const committed = readFileSync(
          new URL(`./fixtures/${file}`, import.meta.url),
        );
        const result = serializeGolden(rows);

        expect(result.bytes.equals(committed)).toBe(true);
        expect(result.sha256).toBe(expectedSha256);
        expect(result.rowCount).toBe(2);
      },
    );
  });

  describe('mixed invoice and partial credit (committed bytes)', () => {
    const committed = readFileSync(
      new URL(
        './fixtures/rzl-golden-mixed-invoice-partial-credit.csv',
        import.meta.url,
      ),
    );

    it('pins mixed 20 / 13 / 10 % lines and a partial 13 % credit', () => {
      const result = serializeGolden(rzlGoldenMixedRows);

      expect(result.bytes.equals(committed)).toBe(true);
      expect(result.sha256).toBe(
        '5fb0dfba73c062dd6f9ed9ff3c2fccf774cdb452ac8bb4679d6d82fab4860051',
      );
      expect(result.rowCount).toBe(4);
    });
  });

  describe('format-evidenced handbook examples (AUT-521, source S1 §2.3)', () => {
    const committed = readFileSync(
      new URL('./fixtures/rzl-draft-evidenced-export.csv', import.meta.url),
    );
    const committedGutschrift = readFileSync(
      new URL(
        './fixtures/rzl-draft-evidenced-gutschrift-only.csv',
        import.meta.url,
      ),
    );

    it('pins handbook single-rate invoices and Gutschrift in ACP draft bytes', () => {
      const result = serializeDraftEvidenced(rzlDraftEvidencedRows);

      expect(result.bytes.equals(committed)).toBe(true);
      expect(result.sha256).toBe(DRAFT_EVIDENCED_SHA256);
      expect(result.rowCount).toBe(4);
    });

    it('pins the Gutschrift booking file against a committed single-document CSV', () => {
      const result = serializeDraftEvidenced([rzlDraftEvidencedRows[3]]);

      expect(result.bytes.equals(committedGutschrift)).toBe(true);
      expect(result.sha256).toBe(DRAFT_EVIDENCED_GUTSCHRIFT_SHA256);
      expect(result.rowCount).toBe(1);
    });
  });

  describe('documented export blockers (no RZL vendor acceptance claimed)', () => {
    it('pins the margin-scheme outcome: blocked, so no rows are produced', () => {
      const blockers = collectBlockersForInvoice(
        marginSchemeInvoiceFixture(),
        buildRzlAllocationRules(steuercodes),
      );
      const golden = JSON.parse(
        readFileSync(
          new URL(
            './fixtures/rzl-margin-scheme-blockers.golden.json',
            import.meta.url,
          ),
          'utf8',
        ),
      );

      expect(blockers).toEqual(golden);
    });

    it('pins the zero-rate outcome for a non-zero gross line', () => {
      const blockers = collectBlockersForInvoice(
        zeroRateInvoiceFixture(),
        buildRzlAllocationRules(steuercodes),
      );
      const golden = JSON.parse(
        readFileSync(
          new URL(
            './fixtures/rzl-zero-rate-blockers.golden.json',
            import.meta.url,
          ),
          'utf8',
        ),
      );

      expect(blockers).toEqual(golden);
    });
  });

  describe('AUT-1049: stock corrections (Bestandsveränderung) without fixed tax code', () => {
    it('serializes plus (2 * 1.2345 -> 2,47) and minus rows built via buildStockAdjustmentRows with BUCHUNGSART BV and empty STEUERCODE (Scenario 1, Anti-criteria 1 & 5)', () => {
      const plusRows = buildStockAdjustmentRows(
        {
          id: '11111111-1111-4111-8111-111111111111',
          seq: BigInt(101),
          site_id: 'site-1',
          quantity: new Prisma.Decimal('2.000'),
          cost_basis: new Prisma.Decimal('1.2345'),
          reason: 'INVENTORY_COUNT',
          note: null,
          reversal_of_transaction_id: null,
          reversed_by: [],
          item: { sku: 'BRK-001', name: 'Brake Pad' },
          createdAt: new Date('2026-01-10T10:00:00.000Z'),
        },
        '2026-01-10',
        '5800',
      );
      const minusRows = buildStockAdjustmentRows(
        {
          id: '22222222-2222-4222-8222-222222222222',
          seq: BigInt(102),
          site_id: 'site-1',
          quantity: new Prisma.Decimal('-1.000'),
          cost_basis: new Prisma.Decimal('12.5000'),
          reason: 'BREAKAGE',
          note: null,
          reversal_of_transaction_id: null,
          reversed_by: [],
          item: { sku: 'BRK-002', name: 'Brake Disc' },
          createdAt: new Date('2026-01-11T10:00:00.000Z'),
        },
        '2026-01-11',
      );

      const result = serializeGolden([...plusRows, ...minusRows]);
      const dataLines = result.csvText.trimEnd().split('\r\n').slice(2);
      expect(dataLines).toHaveLength(2);

      // RZL columns: 1=BUCHUNGSART, 4=SOLL_HABEN, 5=BETRAG, 7=GEGENKONTO, 8=STEUERCODE, 11=OP_MODUS
      const plusFields = dataLines[0].split(';');
      expect(plusFields[1]).toBe('BV');
      expect(plusFields[4]).toBe('S');
      expect(plusFields[5]).toBe('2,47');
      expect(plusFields[7]).toBe('"5800"');
      expect(plusFields[8]).toBe('');
      expect(plusFields[11]).toBe('');

      const minusFields = dataLines[1].split(';');
      expect(minusFields[1]).toBe('BV');
      expect(minusFields[4]).toBe('H');
      expect(minusFields[5]).toBe('12,50');
      expect(minusFields[7]).toBe('');
      expect(minusFields[8]).toBe('');
      expect(minusFields[11]).toBe('');
    });

    it('keeps committed invoice golden lines including STEUERCODE intact when a stock adjustment is in the period (Anti-criterion 3)', () => {
      const committed = readFileSync(
        new URL(
          './fixtures/rzl-golden-rate-20-invoice-credit.csv',
          import.meta.url,
        ),
        'utf8',
      );
      const committedDataLines = committed.trimEnd().split('\r\n').slice(2);

      const adjustmentRows = buildStockAdjustmentRows(
        {
          id: '33333333-3333-4333-8333-333333333333',
          seq: BigInt(103),
          site_id: 'site-1',
          quantity: new Prisma.Decimal('2.000'),
          cost_basis: new Prisma.Decimal('1.2345'),
          reason: 'INVENTORY_COUNT',
          note: null,
          reversal_of_transaction_id: null,
          reversed_by: [],
          item: { sku: 'BRK-001', name: 'Brake Pad' },
          createdAt: new Date('2026-01-12T10:00:00.000Z'),
        },
        '2026-01-12',
        '5800',
      );

      const result = serializeGolden([
        ...rzlGoldenRate20Rows,
        ...adjustmentRows,
      ]);
      const dataLines = result.csvText.trimEnd().split('\r\n').slice(2);
      expect(dataLines).toHaveLength(committedDataLines.length + 1);
      expect(dataLines.slice(0, committedDataLines.length)).toEqual(
        committedDataLines,
      );
      expect(dataLines[0].split(';')[8]).toBe('20');
      expect(dataLines[1].split(';')[8]).toBe('20');

      const adjFields = dataLines[committedDataLines.length].split(';');
      expect(adjFields[1]).toBe('BV');
      expect(adjFields[5]).toBe('2,47');
      expect(adjFields[8]).toBe('');
    });
  });
});
