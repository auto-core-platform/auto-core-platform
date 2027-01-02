import { describe, expect, it, vi } from 'vitest';
import { WarrantyClaimType } from '@prisma/client';
import { I18N_TRANSLATION_BUNDLE_VERSION } from '../common/i18n/display-language.js';
import { buildInvoiceDocument } from './invoice-pdf.document.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import type {
  InvoiceSnapshotV2,
  InvoiceSnapshotV2Item,
} from './invoice-snapshot-v2.js';
import {
  loadInvoiceWarrantyClaims,
  snapshotLineClaims,
  warrantyClaimsSnapshot,
  type InvoiceWarrantyClaim,
} from './invoice-warranty-claims.js';

const WARRANTY: InvoiceWarrantyClaim = {
  id: 'claim-a',
  type: WarrantyClaimType.GARANTIE,
  external_reference: 'HER-1',
};
const GOODWILL: InvoiceWarrantyClaim = {
  id: 'claim-b',
  type: WarrantyClaimType.KULANZ,
  external_reference: 'HER-2',
};

const item = (id: string, claimId?: string): InvoiceSnapshotV2Item =>
  ({
    id,
    description: id,
    quantity: '1.000',
    unit_price: '10.00',
    tax_rate: '20.00',
    line_discount_type: null,
    line_discount_value: null,
    net: '10.00',
    tax: '2.00',
    gross: '12.00',
    revenue_group_name: null,
    ...(claimId ? { warranty_claim_id: claimId } : {}),
  }) as InvoiceSnapshotV2Item;

function printed(
  claims: InvoiceWarrantyClaim[],
  items: InvoiceSnapshotV2Item[],
  locale: 'de' | 'en' = 'de',
) {
  const snapshot = {
    schema_version: 2,
    document_kind: 'INVOICE',
    document_locale: locale,
    format_locale: 'de-AT',
    translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
    legal_text_version: null,
    template_version: 'invoice-pdf-v1',
    site_id: 'site',
    legal_entity_id: 'entity',
    currency: 'EUR',
    seller: { name: 'E2E GmbH', country_iso: 'AT' },
    customer: { type: 'BUSINESS', company_name: 'OEM AG' },
    vehicle: null,
    date: '2026-01-10',
    due_date: '2026-01-24',
    supply_date_from: '2026-01-10',
    supply_date_to: '2026-01-10',
    payment_terms: { days: 14, text: '' },
    items,
    tax_breakdown: [{ rate: '20.00', net: '20.00', tax: '4.00' }],
    total_net: '20.00',
    total_tax: '4.00',
    total_gross: '24.00',
    notes: null,
    tax_mode: 'STANDARD',
    snapshot_created_at: '2026-01-10T00:00:00.000Z',
    ...warrantyClaimsSnapshot(claims),
  } as unknown as InvoiceSnapshotV2;
  const renderable = toRenderableInvoiceSnapshot(snapshot, 'RE-1', 'id')!;
  const document = buildInvoiceDocument(renderable, { tenantId: 't' });
  return JSON.stringify(document.snapshot.blocks);
}

function tableFirstCells(blocks: string): string[] {
  const table = (
    JSON.parse(blocks) as Array<{
      type: string;
      rows?: Array<{ cells: string[] }>;
    }>
  ).find((block) => block.type === 'table');
  return table!.rows!.map((row) => row.cells[0]);
}

describe('warranty claims on the invoice (AUT-4228)', () => {
  it('prints the manufacturer reference of the one claim of the invoice', () => {
    const blocks = printed([WARRANTY], [item('Pumpe', 'claim-a')]);
    expect(blocks).toContain('"label":"Garantieantrag","value":"HER-1"');
    expect(tableFirstCells(blocks)).toEqual(['Pumpe']);
  });

  it('prints no reference row while the claim has none', () => {
    const blocks = printed(
      [{ id: 'claim-a', type: WarrantyClaimType.GARANTIE }],
      [item('Pumpe', 'claim-a')],
    );
    expect(blocks).not.toContain('Garantieantrag');
  });

  it('groups the lines of two claims under both references, other lines last', () => {
    const blocks = printed(
      [WARRANTY, GOODWILL],
      [item('Öl'), item('Dichtung', 'claim-b'), item('Pumpe', 'claim-a')],
    );
    expect(tableFirstCells(blocks)).toEqual([
      'Garantieantrag HER-1',
      'Pumpe',
      'Kulanzantrag HER-2',
      'Dichtung',
      'Positionen ohne Antrag',
      'Öl',
    ]);
  });

  it('names a claim without a reference in its heading, in English too', () => {
    const blocks = printed(
      [WARRANTY, { id: 'claim-b', type: WarrantyClaimType.GEWAEHRLEISTUNG }],
      [item('a', 'claim-a'), item('b', 'claim-b')],
      'en',
    );
    expect(tableFirstCells(blocks)).toEqual([
      'Warranty claim HER-1',
      'a',
      'Statutory warranty claim without manufacturer reference',
      'b',
    ]);
  });

  it('loads the claims of the invoice and its lines within the tenant', async () => {
    const findMany = vi.fn(() =>
      Promise.resolve([
        { id: 'claim-a', type: 'GARANTIE', external_reference: ' HER-1 ' },
        { id: 'claim-b', type: 'KULANZ', external_reference: '  ' },
      ]),
    );
    const claims = await loadInvoiceWarrantyClaims(
      { warrantyClaim: { findMany } } as never,
      'tenant-1',
      {
        warranty_claim_id: null,
        items: [
          { warranty_claim_id: 'claim-a' },
          { warranty_claim_id: 'claim-b' },
          { warranty_claim_id: 'claim-a' },
          {},
        ],
      },
    );
    expect(claims).toEqual([
      { id: 'claim-a', type: 'GARANTIE', external_reference: 'HER-1' },
      { id: 'claim-b', type: 'KULANZ' },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: { in: ['claim-a', 'claim-b'] } },
      }),
    );
  });

  it('does not query and adds no snapshot field without a claim', async () => {
    const findMany = vi.fn();
    const claims = await loadInvoiceWarrantyClaims(
      { warrantyClaim: { findMany } } as never,
      'tenant-1',
      { items: [{ warranty_claim_id: null }] },
    );
    expect(findMany).not.toHaveBeenCalled();
    expect(warrantyClaimsSnapshot(claims)).toEqual({});
    expect(
      snapshotLineClaims(
        [{ id: 'i', warranty_claim_id: 'unknown' }],
        claims,
      )('i'),
    ).toEqual({});
  });
});
