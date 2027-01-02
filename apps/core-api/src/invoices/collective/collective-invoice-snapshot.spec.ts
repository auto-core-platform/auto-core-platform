import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { hashInvoiceSnapshot } from '../invoice-snapshot-hash.js';
import { buildInvoiceDocument } from '../invoice-pdf.document.js';
import { documentText } from '../invoice-pdf.spec.support.js';
import { toRenderableInvoiceSnapshot } from '../invoice-snapshot-render.adapter.js';
import { isInvoiceSnapshotV3 } from '../invoice-snapshot-v3.js';
import { collectCollectiveInvoiceProblems } from './collective-invoice-snapshot.js';
import {
  collectiveDelivery,
  collectiveInput,
  collectiveLine,
  collectiveRecipient,
  collectiveTx,
  germanLine,
  prepareCollective,
  structuredSeller,
  withBrandingWriter,
} from './collective-invoice.spec.support.js';
import type {
  CollectiveInvoiceInput,
  CollectiveInvoiceLine,
} from './collective-invoice.types.js';
import {
  asMember,
  inClosingUntil,
} from '../../finance/closing-permission.spec.support.js';

const d = (value: string) => new Prisma.Decimal(value);

const problemsOf = (
  overrides: Partial<CollectiveInvoiceInput>,
  tx = collectiveTx(),
) =>
  withBrandingWriter(() =>
    collectCollectiveInvoiceProblems(tx as never, collectiveInput(overrides)),
  );

const refusal = (code: string) => ({
  response: expect.objectContaining({ code }),
});

describe('prepareCollectiveInvoice (AUT-4537)', () => {
  it('AC6: taxes the sum of the lines once, so three lines of 0.33 cost 1.19', async () => {
    const { snapshot } = await prepareCollective({
      deliveries: ['1', '2', '3'].map((id) => collectiveDelivery(id)),
      lines: ['1', '2', '3'].map((id) => collectiveLine(id, id, '0.33')),
    });

    expect(snapshot).toMatchObject({
      total_net: '0.99',
      total_tax: '0.20',
      total_gross: '1.19',
      tax_breakdown: [
        { rate: '20.00', net: '0.99', tax: '0.20', gross: '1.19' },
      ],
    });
    expect(snapshot).not.toHaveProperty('rounding_amount');
  });

  it('AC7: bills the frozen open net of a line with a flat discount after a return', async () => {
    // 3 x 3.50 less 0.50 = 10.00; one came back for 3.33.
    const { snapshot } = await prepareCollective({
      lines: [
        collectiveLine('1', '1', '6.67', {
          quantity: d('2'),
          unitPrice: d('3.50'),
          discountType: 'FLAT_AMOUNT',
          discountValue: d('0.50'),
        }),
      ],
    });

    expect(snapshot.items[0]).toMatchObject({
      net: '6.67',
      line_discount_type: 'FLAT_AMOUNT',
      delivery_id: '1',
      delivery_line_id: 'delivery-line-1',
    });
    expect(snapshot.items[0]).not.toHaveProperty('net_before_invoice_discount');
    expect(snapshot).toMatchObject({ total_net: '6.67', total_tax: '1.33' });
  });

  it('AC14: keeps the VAT rate of each handover', async () => {
    const { snapshot, allocations } = await prepareCollective(
      {
        lines: [
          collectiveLine('1', '1', '100.00', { taxRate: d('19') }),
          collectiveLine('2', '1', '100.00', { taxRate: d('16') }),
        ],
      },
      collectiveTx({ country_iso: 'DE', vat_id: 'DE123456789' }),
    );

    expect(snapshot.total_gross).toBe('235.00');
    expect(
      Object.fromEntries(
        snapshot.tax_breakdown.map(({ rate, tax }) => [rate, tax]),
      ),
    ).toEqual({ '19.00': '19.00', '16.00': '16.00' });
    expect(allocations.get('2')).toMatchObject({
      sourceCategoryKey: 'revenue_group:5',
      taxRate: '16.00',
    });
  });

  it('dates an invoice issued after midnight in Vienna in the new year', async () => {
    const prepared = await prepareCollective({
      issueDate: new Date('2026-12-31T23:30:00.000Z'),
      deliveries: [
        collectiveDelivery('1', { date: '2026-12-01' }),
        collectiveDelivery('2', { date: '2026-12-31' }),
      ],
      lines: [
        collectiveLine('1', '1', '10.00'),
        collectiveLine('2', '2', '10.00'),
      ],
    });

    expect(prepared.snapshot).toMatchObject({
      date: '2027-01-01',
      due_date: '2027-01-15',
      supply_date_from: '2026-12-01',
      supply_date_to: '2026-12-31',
      billing_month: '2026-12',
      billing_time_zone: 'Europe/Vienna',
    });
    expect(prepared.invoiceDate.toISOString()).toBe('2027-01-01T12:00:00.000Z');
  });

  it('writes a valid v3 snapshot without the number, the collector or undefined values', async () => {
    const { snapshot } = await prepareCollective({
      lines: [
        collectiveLine('1', '1', '10.00', { unit: null, partNumber: null }),
      ],
    });

    expect(isInvoiceSnapshotV3(snapshot)).toBe(true);
    expect(JSON.parse(JSON.stringify(snapshot))).toStrictEqual(snapshot);
    expect(hashInvoiceSnapshot(snapshot)).toEqual(expect.any(String));
    expect(snapshot).not.toHaveProperty('invoice_number');
    expect(snapshot.deliveries).toEqual([
      {
        id: '1',
        number: 'LS-2026-1',
        date: '2026-12-03',
        sales_order_id: 'order-1',
        order_number: 'SO-1',
      },
    ]);
  });

  it('freezes the language of an English customer and prints it', async () => {
    const { snapshot } = await prepareCollective({
      recipient: { ...collectiveRecipient, preferred_language: 'en' },
    });
    const document = buildInvoiceDocument(
      toRenderableInvoiceSnapshot(snapshot, 'RE-1', 'invoice-1')!,
      { tenantId: 'tenant-a' },
    );

    expect(snapshot.document_locale).toBe('en');
    expect(snapshot.payment_terms.text).toBe(
      'Payable within 14 days without deduction.',
    );
    expect(documentText(document)).toMatch(/Delivery note LS-2026-1 of \S+/);
  });

  it('issues with a logo and locks its file', async () => {
    const tx = collectiveTx();
    tx.documentBrandProfile.findFirst.mockResolvedValue({
      id: 'a2a0f3f0-5b1d-4c0a-8e4d-1f0a1b2c3d4e',
      active_revision: 2,
      active_logo_asset_id: 'b3b1a4a0-6c1e-4d1b-9f5e-0a1b2c3d4e5f',
      active_theme: {
        schemaVersion: 1,
        presetId: 'standard-v1',
        logoAssetId: 'b3b1a4a0-6c1e-4d1b-9f5e-0a1b2c3d4e5f',
        primaryColor: '#111827',
        secondaryColor: '#E5E7EB',
        fontId: 'acp-sans-v1',
        headerBand: 'none',
        footerBand: 'none',
        headerText: '',
        footerText: '',
      },
    });
    tx.documentBrandAsset.findFirst.mockResolvedValue({
      id: 'b3b1a4a0-6c1e-4d1b-9f5e-0a1b2c3d4e5f',
      bucket: 'private',
      object_key: 'logo.png',
      object_generation: '1',
      sha256: 'c'.repeat(64),
      detected_mime_type: 'image/png',
      pixel_width: 100,
      pixel_height: 50,
    });

    await expect(problemsOf({}, tx)).resolves.toEqual([]);
    await prepareCollective({}, tx, { lockLogo: false });
    expect(tx.$queryRaw).not.toHaveBeenCalled();

    const { snapshot, logoAssetId } = await prepareCollective({}, tx);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(logoAssetId).toBe('b3b1a4a0-6c1e-4d1b-9f5e-0a1b2c3d4e5f');
    expect(snapshot.branding?.logo?.sha256).toBe('c'.repeat(64));
  });

  it('AUT-4542: returns the profile of an invoice that must be structured', async () => {
    const structured = await prepareCollective(
      { lines: [germanLine('1', '100.00')] },
      collectiveTx(structuredSeller()),
    );
    const ordinary = await prepareCollective();

    expect(structured.eInvoiceProfile?.profileCode).toBe('XRECHNUNG_CII_3_0');
    expect(ordinary.eInvoiceProfile).toBeNull();
  });

  it('refuses a seller name the PDF fonts cannot print', async () => {
    await expect(
      prepareCollective({}, collectiveTx({ name: 'Werkstatt \u{1F697}' })),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe('collectCollectiveInvoiceProblems (AUT-4537)', () => {
  it('lists every problem with its details, one per revenue group and rate', async () => {
    const problems = await problemsOf({
      recipient: { ...collectiveRecipient, address_street: null },
      lines: [
        collectiveLine('1', '1', '10.00'),
        collectiveLine('2', '1', '10.00', { taxRate: d('10') }),
        collectiveLine('3', '1', '10.00', { taxRate: d('10') }),
      ],
    });

    expect(problems).toEqual([
      {
        code: 'CUSTOMER_IDENTITY_INCOMPLETE',
        missingFields: ['address_street'],
      },
      {
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        missingFields: ['mapping_rules'],
        lineNumber: '2',
        taxRate: '10.00',
      },
    ]);
  });

  it('refuses an exchange part whose old-part VAT this invoice cannot bill (AUT-4908)', async () => {
    const lines = [
      collectiveLine('1', '1', '100.00', {
        taxRate: d('19'),
        lineKind: 'PART_EXCHANGE',
      }),
    ];
    const german = () =>
      collectiveTx({ country_iso: 'DE', vat_id: 'DE123456789' });

    await expect(problemsOf({ lines }, german())).resolves.toContainEqual({
      code: 'COLLECTIVE_INVOICE_ALTTEIL_VAT',
      lineNumber: '1',
    });
    await expect(
      problemsOf(
        {
          lines,
          recipient: { ...collectiveRecipient, vat_flat_rate_farmer: true },
        },
        german(),
      ),
    ).resolves.not.toContainEqual(
      expect.objectContaining({ code: 'COLLECTIVE_INVOICE_ALTTEIL_VAT' }),
    );
  });

  it('names missing payment terms, not an incomplete seller', async () => {
    const tx = collectiveTx({ payment_terms_days: null });

    await expect(problemsOf({}, tx)).resolves.toEqual([
      { code: 'INVOICE_PAYMENT_TERMS_MISSING' },
    ]);
  });

  it('names a locked period, as the issue does', async () => {
    const tx = collectiveTx();
    tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
      lock_date: new Date('2099-12-31T00:00:00.000Z'),
    });

    await expect(problemsOf({}, tx)).resolves.toEqual([
      { code: 'FISCAL_PERIOD_LOCKED' },
    ]);
  });

  it('names a month in closing for a user without the permission only (AUT-4900)', async () => {
    const tx = collectiveTx();
    tx.legalEntityFinanceSettings.findFirst.mockResolvedValue(
      inClosingUntil('2099-12-31'),
    );

    await expect(asMember('SALES', () => problemsOf({}, tx))).resolves.toEqual([
      { code: 'FISCAL_PERIOD_IN_CLOSING' },
    ]);
    await expect(
      asMember('ACCOUNTING', () => problemsOf({}, tx)),
    ).resolves.toEqual([]);
  });

  it('asks for the UID of a business above EUR 10,000 gross in Austria', async () => {
    const lines = [collectiveLine('1', '1', '9000.00')];

    await expect(problemsOf({ lines })).resolves.toEqual([
      { code: 'AT_RECIPIENT_UID_REQUIRED', missingFields: ['vat_id'] },
    ]);
    await expect(prepareCollective({ lines })).rejects.toMatchObject(
      refusal('AT_RECIPIENT_UID_REQUIRED'),
    );
  });

  it('AUT-4542: has no problem with a complete structured invoice', async () => {
    const tx = collectiveTx(structuredSeller());

    await expect(
      problemsOf({ lines: [germanLine('1', '100.00')] }, tx),
    ).resolves.toEqual([]);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('AUT-4542: names the missing buyer reference of an XRechnung', async () => {
    const tx = collectiveTx(structuredSeller({ buyer_reference: null }));

    await expect(
      problemsOf({ lines: [germanLine('1', '100.00')] }, tx),
    ).resolves.toEqual([
      {
        code: 'E_INVOICE_FACTS_INCOMPLETE',
        missingFields: ['buyer_reference'],
      },
    ]);
  });

  it.each<[string, Partial<CollectiveInvoiceLine>, object]>([
    ['the VAT rate 16 % (case 14)', { taxRate: d('16') }, { taxRate: '16.00' }],
    ['a unit without a code', { unit: 'set' }, {}],
    ['no unit', { unit: null }, {}],
  ])(
    'AUT-4542: names the first line of an e-invoice with %s',
    async (_name, refused, details) => {
      const lines = [
        germanLine('1', '100.00'),
        germanLine('2', '100.00', refused),
        germanLine('3', '100.00', refused),
      ];

      await expect(
        problemsOf({ lines }, collectiveTx(structuredSeller())),
      ).resolves.toEqual([
        { code: 'E_INVOICE_FACTS_INCOMPLETE', lineNumber: '2', ...details },
      ]);
    },
  );

  it('does not hide a failure that is no answer for the user', async () => {
    const tx = collectiveTx();
    tx.legalEntityAccountingProfile.findFirst.mockRejectedValue(
      new Error('connection lost'),
    );

    await expect(problemsOf({}, tx)).rejects.toThrow('connection lost');
  });
});
