import { describe, expect, it } from 'vitest';
import {
  groupLegacyLinesByJob,
  toLegacyDetail,
  toLegacySummary,
} from './legacy-document.mapper.js';

const dec = (v: string) => ({ toFixed: () => v });
const line = (n: number, job: string | null, extra: object = {}) => ({
  line_no: n,
  line_type: 'LABOR' as const,
  job_no: job,
  job_text: job ? `Job ${job}` : null,
  code: 'OP',
  description: `Line ${n}`,
  vat_note: null,
  cost_bearer: null,
  payload_json: { quantity: '1.000', net: '10.00', unit: 'h' },
  ...extra,
});

describe('legacy document mapper', () => {
  it('groups lines by job in line order and takes the first cost bearer', () => {
    const jobs = groupLegacyLinesByJob([
      line(3, 'J2', { cost_bearer: 'WARRANTY' }),
      line(1, 'J1'),
      line(2, 'J1', { cost_bearer: 'CUSTOMER' }),
      line(4, null),
    ]);
    expect(jobs.map((j) => [j.job_no, j.lines.map((l) => l.line_no)])).toEqual([
      ['J1', [1, 2]],
      ['J2', [3]],
      [null, [4]],
    ]);
    expect(jobs[0].cost_bearer).toBe('CUSTOMER');
    expect(jobs[1].cost_bearer).toBe('WARRANTY');
    expect(jobs[0].lines[0]).toMatchObject({ net: '10.00', unit: 'h' });
  });

  it('maps the summary with original number, date and pdf flag', () => {
    const summary = toLegacySummary({
      id: 'a',
      doc_type: 'INVOICE',
      origin: 'PRIOR_SYSTEM',
      doc_no: '000123',
      doc_date: new Date('2019-03-04T00:00:00.000Z'),
      order_no: null,
      customer_id: null,
      vehicle_id: null,
      vin_snapshot: null,
      mileage: null,
      currency: 'EUR',
      net_total: dec('100.00'),
      vat_total: dec('20.00'),
      gross_total: dec('120.00'),
      payload_json: { detail_level: 'SUMMARY', summary_text: 'Service' },
      file_ref: null,
      legal_hold: true,
    });
    expect(summary).toMatchObject({
      doc_no: '000123',
      doc_date: '2019-03-04',
      origin: 'PRIOR_SYSTEM',
      detail_level: 'SUMMARY',
      summary_text: 'Service',
      has_pdf: false,
      legal_hold: true,
    });
  });
});

describe('legacy document detail due date (AUT-4370)', () => {
  const row = {
    id: 'a',
    doc_type: 'INVOICE' as const,
    origin: 'SOURCE' as const,
    doc_no: '1',
    doc_date: new Date('2019-03-04T00:00:00.000Z'),
    order_no: null,
    customer_id: null,
    vehicle_id: null,
    vin_snapshot: null,
    mileage: null,
    currency: 'EUR',
    net_total: dec('1.00'),
    vat_total: dec('0.00'),
    gross_total: dec('1.00'),
    payload_json: {},
    file_ref: null,
    legal_hold: false,
  };

  it('returns the stored day, or null when there is none', () => {
    const due_date = new Date('2019-03-18T00:00:00.000Z');
    expect(toLegacyDetail({ ...row, due_date }, []).due_date).toBe(
      '2019-03-18',
    );
    expect(toLegacyDetail({ ...row, due_date: null }, []).due_date).toBeNull();
  });
});
