import {
  csvCell,
  receivablesCsv,
  RECEIVABLES_CSV_HEADER,
} from './receivables-csv.js';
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
};

describe('receivables CSV', () => {
  it('writes the golden file: BOM, semicolon, CRLF, decimal comma, de-AT dates', () => {
    expect(receivablesCsv([row])).toBe(
      `\ufeff${RECEIVABLES_CSV_HEADER.join(';')}\r\n` +
        'RE-2026-0001;02.11.2026;02.12.2026;"Muster; ""Test"" GmbH";Autohaus GmbH;Hauptstandort;EUR;1000,00;0,00;300,00;700,00;3;DAYS_1_30;20.11.2026;nein;ja\r\n',
    );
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
});
