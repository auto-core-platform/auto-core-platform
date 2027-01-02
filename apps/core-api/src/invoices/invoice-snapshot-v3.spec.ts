import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  prepareCollective,
  returnedPennyLine,
} from './collective/collective-invoice.spec.support.js';
import { omitInvoiceSnapshot } from './invoice-response.mapper.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import { resolveInvoiceSnapshot } from './invoice-snapshot.resolver.js';
import { isInvoiceSnapshotV2 } from './invoice-snapshot-v2.validation.js';
import {
  frozenNetsOf,
  isInvoiceSnapshotV3,
  isIssuedInvoiceSnapshot,
  type InvoiceSnapshotV3,
} from './invoice-snapshot-v3.js';

describe('collective invoice snapshot v3 (AUT-4537)', () => {
  let snapshot: InvoiceSnapshotV3;

  beforeAll(async () => {
    ({ snapshot } = await prepareCollective({ lines: [returnedPennyLine()] }));
  });

  it('is an issued snapshot, but never an ordinary one', () => {
    expect(isInvoiceSnapshotV3(snapshot)).toBe(true);
    expect(isIssuedInvoiceSnapshot(snapshot)).toBe(true);
    expect(isInvoiceSnapshotV2(snapshot)).toBe(false);
  });

  it.each<[string, (valid: InvoiceSnapshotV3) => unknown]>([
    ['another version', (valid) => ({ ...valid, schema_version: 2 })],
    ['no origin', (valid) => ({ ...valid, origin: undefined })],
    ['no deliveries', (valid) => ({ ...valid, deliveries: [] })],
    [
      'a delivery without its date',
      (valid) => ({
        ...valid,
        deliveries: [{ ...valid.deliveries[0], date: undefined }],
      }),
    ],
    [
      'a line of an unknown delivery',
      (valid) => ({
        ...valid,
        items: [{ ...valid.items[0], delivery_id: 'other' }],
      }),
    ],
    ['damaged branding', (valid) => ({ ...valid, branding: {} })],
  ])('refuses a snapshot with %s', (_name, change) => {
    expect(isInvoiceSnapshotV3(change(snapshot))).toBe(false);
  });

  it('has frozen nets only for a collective invoice', () => {
    expect(frozenNetsOf(snapshot)?.get('1')?.toFixed(2)).toBe('0.05');
    expect(frozenNetsOf({ ...snapshot, schema_version: 2 })).toBeNull();
    expect(frozenNetsOf(null)).toBeNull();
  });

  it('passes deliveries and lines on to the PDF', () => {
    const rendered = toRenderableInvoiceSnapshot(snapshot, 'RE-1', 'invoice-1');

    expect(rendered).toMatchObject({
      schema_version: 3,
      invoice_number: 'RE-1',
      deliveries: snapshot.deliveries,
      items: [{ delivery_id: '1', line_total: '0.05' }],
    });
  });

  it('is resolved for printing with the number of the invoice', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'invoice-1',
      status: 'ISSUED',
      invoice_number: 'RE-1',
      snapshot,
    });

    await expect(
      resolveInvoiceSnapshot(
        { client: { invoice: { findFirst } } } as never,
        'invoice-1',
        snapshot,
        'tenant-a',
      ),
    ).resolves.toMatchObject({ schema_version: 3, invoice_number: 'RE-1' });
  });

  describe('invoice answer', () => {
    const answer = (extra: Record<string, unknown> = {}) =>
      omitInvoiceSnapshot({
        id: 'invoice-1',
        status: 'ISSUED',
        origin: 'COLLECTIVE_COUNTER',
        idempotency_key: 'key-1',
        tax_mode: 'STANDARD',
        snapshot,
        items: [
          {
            id: '1',
            quantity: '1.000',
            unit_price: '0.05',
            tax_rate: '20.00',
            line_discount_type: 'PERCENTAGE',
            line_discount_value: '10.00',
          },
        ],
        ...extra,
      } as never) as unknown as Record<string, unknown>;

    it('shows the frozen net and never the request key', () => {
      const response = answer();

      expect(response.items).toEqual([
        expect.objectContaining({ net_amount: '0.05' }),
      ]);
      expect(response).toMatchObject({
        origin: 'COLLECTIVE_COUNTER',
        payment_terms: snapshot.payment_terms,
        tax_breakdown: [expect.objectContaining({ net: '0.05' })],
      });
      expect(response).not.toHaveProperty('idempotency_key');
      expect(response).not.toHaveProperty('snapshot');
      expect(response).not.toHaveProperty('collective_deliveries');
    });

    it('names the delivery notes on the detail read', () => {
      const response = answer({ legal_entity: { country_iso: 'AT' } });

      expect(response.collective_deliveries).toEqual(snapshot.deliveries);
      expect(response.items).toEqual([
        expect.objectContaining({ delivery_id: '1', net_amount: '0.05' }),
      ]);
    });
  });
});
