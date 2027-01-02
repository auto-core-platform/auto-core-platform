import { describe, expect, it } from 'vitest';
import { presentPassThrough } from './invoice-pass-through.js';

const bucket = (rate: string, net: string, tax: string, gross: string) => ({
  rate,
  net,
  tax,
  gross,
});

const standard = bucket('19.00', '10000.00', '1900.00', '11900.00');

describe('presentPassThrough (AUT-4550)', () => {
  it('takes the money paid for the buyer out of the VAT table and totals it apart', () => {
    expect(
      presentPassThrough({
        items: [
          { net: '10000.00' },
          { net: '180.00', non_revenue: 'PASS_THROUGH' },
        ],
        tax_breakdown: [bucket('0.00', '180.00', '0.00', '180.00'), standard],
      }),
    ).toEqual({ tax_breakdown: [standard], pass_through_total: '180.00' });
  });

  it('keeps the rest of a 0 % amount', () => {
    const shown = presentPassThrough({
      items: [{ net: '180.00', non_revenue: 'PASS_THROUGH' }, { net: '20.00' }],
      tax_breakdown: [bucket('0.00', '200.00', '0.00', '200.00')],
    });
    expect(shown.tax_breakdown).toEqual([
      bucket('0.00', '20.00', '0.00', '20.00'),
    ]);
  });

  it('leaves a document without such money as it is', () => {
    expect(
      presentPassThrough({
        items: [{ net: '10000.00' }],
        tax_breakdown: [standard],
      }),
    ).toEqual({ tax_breakdown: [standard] });
  });

  it('AUT-4555: totals NoVA apart from money paid for the buyer', () => {
    expect(
      presentPassThrough({
        items: [
          { net: '10000.00' },
          { net: '180.00', non_revenue: 'PASS_THROUGH' },
          { net: '900.00', non_revenue: 'NOVA' },
        ],
        tax_breakdown: [bucket('0.00', '1080.00', '0.00', '1080.00'), standard],
      }),
    ).toEqual({
      tax_breakdown: [standard],
      pass_through_total: '180.00',
      nova_total: '900.00',
    });
  });
});
