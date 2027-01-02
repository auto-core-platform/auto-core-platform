import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  csvCell,
  receivablesCsv,
  RECEIVABLES_CSV_HEADER,
} from './receivables-csv.js';
import { RECEIVABLE_BUCKET_LABELS_DE } from './receivables-bucket.js';
import type { ReceivableRowDto } from './receivables.dto.js';

const row: ReceivableRowDto = {
  id: 'f7c3c2f0-0000-4000-8000-000000000001',
  invoiceNumber: 'RE-2026-0001',
  status: 'ISSUED',
  invoiceDate: '2026-11-02',
  dueDate: '2026-12-02',
  customerId: 'f7c3c2f0-0000-4000-8000-000000000002',
  customerName: 'Muster; "Test" GmbH',
  customerType: 'COMPANY',
  legalEntityId: null,
  legalEntityName: 'Autohaus GmbH',
  siteId: null,
  siteName: 'Hauptstandort',
  currency: 'EUR',
  gross: '1000.00',
  credited: '0.00',
  paid: '300.00',
  outstanding: '700.00',
  daysOverdue: 3,
  bucket: 'DAYS_1_30',
  lastPaymentDate: '2026-11-20',
  paymentUnderReview: false,
  overpayment: true,
  customerCredit: '82.00',
  payoutOpen: false,
};

describe('receivables CSV', () => {
  it('writes the golden file: BOM, semicolon, CRLF, decimal comma, de-AT dates', () => {
    expect(receivablesCsv([row])).toBe(
      `\ufeff${RECEIVABLES_CSV_HEADER.join(';')}\r\n` +
        'RE-2026-0001;02.11.2026;02.12.2026;"Muster; ""Test"" GmbH";Autohaus GmbH;Hauptstandort;EUR;1000,00;0,00;300,00;700,00;3;1–30 Tage;20.11.2026;nein;ja;82,00\r\n',
    );
  });

  it('writes the credit amount, not only "ja", and 0,00 for a row without credit', () => {
    const csv = receivablesCsv([
      { ...row, outstanding: '0.00', paid: '1082.00', customerCredit: '82.00' },
      { ...row, overpayment: false, customerCredit: '0.00' },
    ]);
    const [header, first, second] = csv.replace('\ufeff', '').split('\r\n');
    expect(header?.endsWith(';Überzahlung;Guthaben')).toBe(true);
    expect(first?.endsWith(';nein;ja;82,00')).toBe(true);
    expect(second?.endsWith(';nein;nein;0,00')).toBe(true);
  });

  it('writes readable age labels instead of enum values', () => {
    const csv = receivablesCsv([
      { ...row, bucket: 'NOT_DUE' },
      { ...row, bucket: 'DAYS_91_PLUS' },
    ]);
    expect(RECEIVABLES_CSV_HEADER).toContain('Alter');
    expect(RECEIVABLES_CSV_HEADER).not.toContain('Bucket');
    expect(csv).toContain(';Nicht fällig;');
    expect(csv).toContain(';Über 90 Tage;');
    expect(csv).not.toMatch(/NOT_DUE|DAYS_/);
  });

  it('writes only the header for no rows', () => {
    expect(receivablesCsv([])).toBe(
      `\ufeff${RECEIVABLES_CSV_HEADER.join(';')}\r\n`,
    );
  });

  it('neutralizes spreadsheet formulas but keeps plain numbers', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('-25,00')).toBe('-25,00');
    expect(csvCell('a;b')).toBe('"a;b"');
  });

  it('keeps the age labels in sync with the web UI wording', () => {
    const deFinance = JSON.parse(
      readFileSync(
        resolve(process.cwd(), '../../locales/de/finance.json'),
        'utf8',
      ),
    ) as { receivables: { buckets: Record<string, string> } };
    expect(RECEIVABLE_BUCKET_LABELS_DE).toEqual(deFinance.receivables.buckets);
  });
});
