import iconv from 'iconv-lite';
import type { OrderFileSpec, OrderRow } from './order-file.format.js';
import { configurableFormatter } from './order-file.formatter.js';

const row = (patch: Partial<OrderRow> = {}): OrderRow => ({
  customerNumber: '0042',
  orderNumber: 'PO-7',
  lineNumber: '1',
  partNumber: '000 915.105',
  quantity: '2',
  unit: 'pcs',
  orderType: 'S1',
  wantedDate: new Date(Date.UTC(2020, 0, 5)),
  reference: 'WO-9',
  description: 'Ölfilter Gehäuse',
  ...patch,
});

const csv: OrderFileSpec = {
  fileType: 'CSV',
  delimiter: ';',
  charset: 'windows-1252',
  lineEnd: 'CRLF',
  header: true,
  wholeQuantities: false,
  columns: [
    { field: 'customerNumber', header: 'Kunde' },
    { field: 'partNumber', header: 'Teil', stripSeparators: true },
    { field: 'quantity', header: 'Menge', decimalSeparator: ',' },
    { field: 'wantedDate', header: 'Termin' },
    { field: 'description', header: 'Text' },
  ],
};

const fixed: OrderFileSpec = {
  fileType: 'FIXED',
  delimiter: ';',
  charset: 'iso-8859-1',
  lineEnd: 'LF',
  header: false,
  wholeQuantities: true,
  columns: [
    { field: 'fixed', text: 'P', length: 1 },
    { field: 'partNumber', length: 14 },
    { field: 'quantity', length: 5, pad: 'left', padChar: '0' },
    { field: 'orderType', length: 3 },
    { field: 'wantedDate', length: 8, dateFormat: 'YYYYMMDD' },
    { field: 'description', length: 20 },
  ],
};

describe('configurableFormatter', () => {
  it('writes the CSV byte by byte: umlauts in windows-1252, leading zeros kept', () => {
    const result = configurableFormatter.render(
      [row({ quantity: '1.5' })],
      csv,
    );

    expect(result.issues).toEqual([]);
    expect(result.content).toEqual(
      iconv.encode(
        'Kunde;Teil;Menge;Termin;Text\r\n0042;000915105;1,5;05.01.2020;Ölfilter Gehäuse\r\n',
        'win1252',
      ),
    );
    expect(result.content.includes(0xd6)).toBe(true);
  });

  it('writes the fixed width file byte by byte', () => {
    const result = configurableFormatter.render([row()], fixed);

    expect(result.issues).toEqual([]);
    expect(result.content).toEqual(
      Buffer.from(
        'P000 915.105   00002S1 20200105Ölfilter Gehäuse    \n',
        'latin1',
      ),
    );
  });

  it('neutralizes text that would be a formula and quotes the delimiter', () => {
    const result = configurableFormatter.render(
      [row({ description: '=1+1;"x"' })],
      { ...csv, header: false, columns: [{ field: 'description' }] },
    );

    expect(result.content.toString()).toBe('"\'=1+1;""x"""\r\n');
  });

  it.each(['=', '+', '-', '@'])(
    'refuses a part number starting with %s instead of changing it',
    (start) => {
      const result = configurableFormatter.render(
        [row({ partNumber: `${start}123` })],
        csv,
      );

      expect(result.issues).toEqual([
        { line: 1, field: 'partNumber', code: 'FORMULA' },
      ]);
    },
  );

  it('refuses decimals for whole quantities, long values, missing part numbers and unknown characters', () => {
    const result = configurableFormatter.render(
      [
        row({ quantity: '1.5' }),
        row({ lineNumber: '2', description: 'x'.repeat(21) }),
        row({ lineNumber: '3', partNumber: '' }),
        row({ lineNumber: '4', description: 'Ω' }),
      ],
      fixed,
    );

    expect(result.issues).toEqual([
      { line: 1, field: 'quantity', code: 'NOT_WHOLE' },
      { line: 2, field: 'description', code: 'TOO_LONG' },
      { line: 3, field: 'partNumber', code: 'MISSING_PART_NUMBER' },
      { line: 4, field: 'description', code: 'BAD_CHARACTER' },
    ]);
  });
});
