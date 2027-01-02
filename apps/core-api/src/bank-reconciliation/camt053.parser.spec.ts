import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  Camt053ContentError,
  Camt053EmptyError,
  parseCamt053,
} from './camt053.parser.js';
import { Camt053EncodingError } from './camt053.encoding.js';

const VALID_CAMT053 = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <Stmt>
      <Id>STMT-2026-001</Id>
      <Acct>
        <Id>
          <IBAN>AT61 1904 3002 3457 3201</IBAN>
        </Id>
      </Acct>
      <Ntry>
        <Amt Ccy="EUR">1250.50</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-11-10</Dt></BookgDt>
        <ValDt><Dt>2026-11-10</Dt></ValDt>
        <AcctSvcrRef>BANK-REF-001</AcctSvcrRef>
        <NtryDtls>
          <TxDtls>
            <RltdPties>
              <Dbtr><Nm>Muster GmbH</Nm></Dbtr>
              <DbtrAcct><Id><IBAN>at48 3200 0000 1234 5864</IBAN></Id></DbtrAcct>
            </RltdPties>
            <RmtInf>
              <Ustrd>Rechnung RE-2026-0042</Ustrd>
            </RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">89.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-11-11</Dt></BookgDt>
        <AcctSvcrRef>BANK-REF-DEBIT-1</AcctSvcrRef>
        <NtryDtls>
          <TxDtls>
            <RltdPties>
              <Dbtr><Nm>Eigene Firma GmbH</Nm></Dbtr>
              <Cdtr><Nm>Stadtwerke</Nm></Cdtr>
            </RltdPties>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="CHF">500.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-11-12</Dt></BookgDt>
        <NtryDtls>
          <TxDtls>
            <Refs><TxId>TX-CHF-002</TxId></Refs>
            <RmtInf><Strd><CdtrRefInf><Ref>RF18539007547034</Ref></CdtrRefInf></Strd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">100.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>PDNG</Sts>
        <BookgDt><Dt>2026-11-13</Dt></BookgDt>
        <AcctSvcrRef>PENDING-001</AcctSvcrRef>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

describe('parseCamt053', () => {
  it('counts pending entries without importing them (AUT-2927)', () => {
    const [statement] = parseCamt053(VALID_CAMT053).statements;
    expect(statement.pendingCount).toBe(1);
    expect(statement.entries.map((e) => e.bankRef)).not.toContain(
      'PENDING-001',
    );
    const coded = VALID_CAMT053.replace(
      '<Sts>PDNG</Sts>',
      '<Sts><Cd>PDNG</Cd></Sts>',
    );
    expect(parseCamt053(coded).statements[0].pendingCount).toBe(1);
  });

  it('reads the statement period from FrToDt and leaves it null when absent', () => {
    const withPeriod = VALID_CAMT053.replace(
      '<Id>STMT-2026-001</Id>',
      '<Id>STMT-2026-001</Id><FrToDt><FrDtTm>2026-11-01T00:00:00</FrDtTm><ToDtTm>2026-11-12T23:59:59</ToDtTm></FrToDt>',
    );
    expect(parseCamt053(withPeriod).statements[0]).toMatchObject({
      periodFrom: '2026-11-01',
      periodTo: '2026-11-12',
    });
    expect(parseCamt053(VALID_CAMT053).statements[0]).toMatchObject({
      periodFrom: null,
      periodTo: null,
    });
  });

  it('parses booked credits and debits, normalizes IBANs, and flags non-EUR credits', () => {
    const result = parseCamt053(VALID_CAMT053);
    expect(result.statements).toHaveLength(1);
    const stmt = result.statements[0];
    expect(stmt.statementId).toBe('STMT-2026-001');
    expect(stmt.receivingIban).toBe('AT611904300234573201');
    expect(stmt.entries).toHaveLength(3);

    expect(stmt.entries[0]).toEqual({
      isCredit: true,
      amount: '1250.50',
      currency: 'EUR',
      nonEur: false,
      bookingDate: '2026-11-10',
      valueDate: '2026-11-10',
      bankRef: 'BANK-REF-001',
      remitterName: 'Muster GmbH',
      remitterIban: 'AT483200000012345864',
      referenceText: 'Rechnung RE-2026-0042',
      isReturnDebit: false,
    });

    expect(stmt.entries[1]).toMatchObject({
      isCredit: false,
      amount: '89.00',
      currency: 'EUR',
      nonEur: false,
      bankRef: 'BANK-REF-DEBIT-1',
      remitterName: 'Stadtwerke',
    });

    expect(stmt.entries[2]).toMatchObject({
      isCredit: true,
      amount: '500.00',
      currency: 'CHF',
      nonEur: true,
      bankRef: 'TX-CHF-002',
      referenceText: 'RF18539007547034',
    });
  });

  it('reads the ultimate creditor for debits without Cdtr and ignores Dbtr', () => {
    const xml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
      <BkToCstmrStmt><Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
        <Ntry><Amt Ccy="EUR">120.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-11-10</Dt></BookgDt>
          <NtryDtls><TxDtls><RltdPties>
            <Dbtr><Nm>Eigene Firma GmbH</Nm></Dbtr>
            <UltmtCdtr><Nm>Wasserwerk</Nm></UltmtCdtr>
          </RltdPties></TxDtls></NtryDtls>
        </Ntry></Stmt></BkToCstmrStmt></Document>`;
    expect(parseCamt053(xml).statements[0].entries[0].remitterName).toBe(
      'Wasserwerk',
    );
  });

  it('rejects a credit entry that lacks a stable bank reference', () => {
    const missingRefXml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
      <BkToCstmrStmt><Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
        <Ntry><Amt Ccy="EUR">50.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-10</Dt></BookgDt></Ntry>
      </Stmt></BkToCstmrStmt></Document>`;
    expect(() => parseCamt053(missingRefXml)).toThrow(BadRequestException);
    expect(() => parseCamt053(missingRefXml)).toThrow(Camt053ContentError);
  });

  it('names the field REFERENCE of a credit entry without bank reference', () => {
    const xml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
      <BkToCstmrStmt><Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
        <Ntry><Amt Ccy="EUR">50.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-10</Dt></BookgDt></Ntry>
      </Stmt></BkToCstmrStmt></Document>`;
    expect(() => parseCamt053(xml)).toThrow(
      expect.objectContaining({ entry: 1, field: 'REFERENCE' }),
    );
  });

  it('names AMOUNT, DATE and DIRECTION for the matching faulty entry', () => {
    const entry = (inner: string) =>
      `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
      <BkToCstmrStmt><Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
        <Ntry>${inner}</Ntry>
      </Stmt></BkToCstmrStmt></Document>`;
    const ref = '<AcctSvcrRef>R1</AcctSvcrRef>';
    const date = '<BookgDt><Dt>2026-11-10</Dt></BookgDt>';
    expect(() =>
      parseCamt053(entry(`<CdtDbtInd>CRDT</CdtDbtInd>${date}${ref}`)),
    ).toThrow(expect.objectContaining({ entry: 1, field: 'AMOUNT' }));
    expect(() =>
      parseCamt053(
        entry(`<Amt Ccy="EUR">5.00</Amt><CdtDbtInd>CRDT</CdtDbtInd>${ref}`),
      ),
    ).toThrow(expect.objectContaining({ entry: 1, field: 'DATE' }));
    expect(() =>
      parseCamt053(entry(`<Amt Ccy="EUR">5.00</Amt>${date}${ref}`)),
    ).toThrow(expect.objectContaining({ entry: 1, field: 'DIRECTION' }));
  });

  it('flags a statement without account IBAN as content error with no entry number', () => {
    const noIbanXml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
      <BkToCstmrStmt><Stmt><Id>S1</Id></Stmt></BkToCstmrStmt></Document>`;
    expect(() => parseCamt053(noIbanXml)).toThrow(Camt053ContentError);
    try {
      parseCamt053(noIbanXml);
    } catch (error) {
      expect((error as Camt053ContentError).entry).toBeNull();
    }
  });

  it('reports whitespace/comment-only files as empty, not as a wrong format', () => {
    expect(() => parseCamt053('  <!-- nothing -->  ')).toThrow(
      Camt053EmptyError,
    );
    expect(() => parseCamt053('<foo/>')).not.toThrow(Camt053EmptyError);
  });

  it('rejects XML with DOCTYPE/ENTITY declarations and non-camt.053 namespaces', () => {
    expect(() =>
      parseCamt053('<!DOCTYPE foo [<!ENTITY xxe "test">]><Document/>'),
    ).toThrow(BadRequestException);
    expect(() =>
      parseCamt053(
        '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"/>',
      ),
    ).toThrow(BadRequestException);
  });

  describe('AUT-1222 value validation', () => {
    const entryXml = (opts: {
      amt?: string;
      bookg?: string;
      val?: string;
      name?: string;
    }) => `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
      <BkToCstmrStmt><Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
        <Ntry><Amt Ccy="EUR">${opts.amt ?? '10.00'}</Amt><CdtDbtInd>CRDT</CdtDbtInd>
          <BookgDt><Dt>${opts.bookg ?? '2026-11-10'}</Dt></BookgDt>
          ${opts.val ? `<ValDt><Dt>${opts.val}</Dt></ValDt>` : ''}
          <AcctSvcrRef>REF-1</AcctSvcrRef>
          <NtryDtls><TxDtls><RltdPties><Dbtr><Nm>${opts.name ?? 'Muster'}</Nm></Dbtr></RltdPties></TxDtls></NtryDtls>
        </Ntry>
      </Stmt></BkToCstmrStmt></Document>`;

    it.each(['2026-13-45', '2026-02-30'])(
      'rejects invalid BookgDt %s with the entry number',
      (bookg) => {
        expect(() => parseCamt053(entryXml({ bookg }))).toThrow(
          `Entry #1 has an invalid BookgDt "${bookg}".`,
        );
      },
    );

    it.each(['2026-13-45', '2026-02-30'])(
      'rejects invalid ValDt %s with the entry number',
      (val) => {
        expect(() => parseCamt053(entryXml({ val }))).toThrow(
          expect.objectContaining({
            message: `Entry #1 has an invalid ValDt "${val}".`,
            field: 'VALUE_DATE',
          }),
        );
      },
    );

    it.each(['99999999999.99', '10.005', '1.', '-5.00'])(
      'rejects amount %s',
      (amt) => {
        expect(() => parseCamt053(entryXml({ amt }))).toThrow(
          'Entry #1 has invalid or missing Amt/Ccy.',
        );
      },
    );

    it('normalizes valid amounts without float rounding', () => {
      const amountOf = (amt: string) =>
        parseCamt053(entryXml({ amt })).statements[0].entries[0].amount;
      expect(amountOf('1250.5')).toBe('1250.50');
      expect(amountOf('1.1')).toBe('1.10');
      expect(amountOf('9999999999.99')).toBe('9999999999.99');
      expect(amountOf('7')).toBe('7.00');
    });

    it.each(['&#0;', '&#x110000;', '&#xD800;', '&#x1;'])(
      'rejects invalid character reference %s',
      (name) => {
        expect(() => parseCamt053(entryXml({ name }))).toThrow(
          'Malformed XML: invalid character reference.',
        );
      },
    );

    it('still decodes allowed character references', () => {
      const result = parseCamt053(entryXml({ name: 'A&#x20AC;&#9;B' }));
      expect(result.statements[0].entries[0].remitterName).toBe('A€\tB');
    });
  });

  describe('AUT-2911 collective booking', () => {
    const tx = (name: string, amt: string | null, ref: string) => `
          <TxDtls>
            ${amt ? `<AmtDtls><TxAmt><Amt Ccy="EUR">${amt}</Amt></TxAmt></AmtDtls>` : ''}
            <RltdPties><Dbtr><Nm>${name}</Nm></Dbtr></RltdPties>
            <RmtInf><Ustrd>${ref}</Ustrd></RmtInf>
          </TxDtls>`;
    const collective = (
      a: string | null,
      b: string | null,
    ) => `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
  <Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
  <Ntry><Amt Ccy="EUR">5000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
    <BookgDt><Dt>2026-11-10</Dt></BookgDt><AcctSvcrRef>SAMMEL-1</AcctSvcrRef>
    <NtryDtls>${tx('Johanna Huber', a, 'RE-2026-0034')}${tx('Markus Gruber', b, 'RE-2026-0036')}
    </NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

    it('splits two payments with amounts into two entries that sum to the booking', () => {
      const entries = parseCamt053(collective('2780.16', '2219.84'))
        .statements[0].entries;
      expect(entries.map((e) => e.amount)).toEqual(['2780.16', '2219.84']);
      expect(entries.map((e) => e.remitterName)).toEqual([
        'Johanna Huber',
        'Markus Gruber',
      ]);
      expect(entries.map((e) => e.referenceText)).toEqual([
        'RE-2026-0034',
        'RE-2026-0036',
      ]);
      expect(new Set(entries.map((e) => e.bankRef)).size).toBe(2);
      expect(entries[0].collectiveParent).toEqual({
        bankRef: 'SAMMEL-1',
        amount: '5000.00',
      });
    });

    it.each([
      ['an amount is missing', '2780.16', null],
      ['the amounts do not add up', '2780.16', '2000.00'],
    ])(
      'keeps one entry with the count and all names and purposes when %s',
      (_case, a, b) => {
        const entries = parseCamt053(collective(a, b)).statements[0].entries;
        expect(entries).toHaveLength(1);
        expect(entries[0].amount).toBe('5000.00');
        expect(entries[0].collectiveCount).toBe(2);
        expect(entries[0].remitterIban).toBeNull();
        expect(entries[0].remitterName).toBe('Johanna Huber / Markus Gruber');
        expect(entries[0].referenceText).toBe('RE-2026-0034 / RE-2026-0036');
      },
    );

    it('keys split payments by their own reference when each has one', () => {
      const xml = collective('2780.16', '2219.84')
        .replace(
          '<RltdPties><Dbtr><Nm>Johanna',
          '<Refs><TxId>A</TxId></Refs><RltdPties><Dbtr><Nm>Johanna',
        )
        .replace(
          '<RltdPties><Dbtr><Nm>Markus',
          '<Refs><TxId>B</TxId></Refs><RltdPties><Dbtr><Nm>Markus',
        );
      const refs = parseCamt053(xml).statements[0].entries.map(
        (e) => e.bankRef,
      );
      expect(refs).toEqual(['SAMMEL-1/A', 'SAMMEL-1/B']);
    });
  });
});

describe('parseCamt053 payee account of a debit (AUT-2914)', () => {
  const debit = (parties: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
  <Id>S1</Id><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
  <Ntry><Amt Ccy="EUR">763.20</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
    <BookgDt><Dt>2026-11-10</Dt></BookgDt><AcctSvcrRef>D-1</AcctSvcrRef>
    <NtryDtls><TxDtls><RltdPties>${parties}</RltdPties></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

  it('reads the creditor account, not our own debtor account', () => {
    const entry = parseCamt053(
      debit(`<Dbtr><Nm>Wir GmbH</Nm></Dbtr>
        <DbtrAcct><Id><IBAN>AT611904300234573201</IBAN></Id></DbtrAcct>
        <Cdtr><Nm>Teile Lieferant GmbH</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>de89 3704 0044 0532 0130 00</IBAN></Id></CdtrAcct>`),
    ).statements[0].entries[0];
    expect(entry.remitterIban).toBe('DE89370400440532013000');
    expect(entry.remitterName).toBe('Teile Lieferant GmbH');
  });

  it('has no payee account when only our own debtor account is given', () => {
    const entry = parseCamt053(
      debit(`<DbtrAcct><Id><IBAN>AT611904300234573201</IBAN></Id></DbtrAcct>`),
    ).statements[0].entries[0];
    expect(entry.remitterIban).toBeNull();
  });
});

describe('parseCamt053 return debits (AUT-2912)', () => {
  const entry = (indicator: string, extra: string, details = '') => `
    <Ntry>
      <Amt Ccy="EUR">2734.08</Amt>
      <CdtDbtInd>${indicator}</CdtDbtInd>
      ${extra}
      <Sts>BOOK</Sts>
      <BookgDt><Dt>2026-11-11</Dt></BookgDt>
      <AcctSvcrRef>REF-${indicator}-${extra.length}</AcctSvcrRef>
      <NtryDtls><TxDtls>${details}</TxDtls></NtryDtls>
    </Ntry>`;
  const file = (entries: string) => `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
  <Id>S</Id><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>${entries}
</Stmt></BkToCstmrStmt></Document>`;
  const flags = (xml: string) =>
    parseCamt053(file(xml)).statements[0].entries.map((e) => e.isReturnDebit);

  it('flags a debit with RvslInd true as a return debit', () => {
    expect(flags(entry('DBIT', '<RvslInd>true</RvslInd>'))).toEqual([true]);
  });

  it('flags a debit with return info (RtrInf) as a return debit', () => {
    expect(
      flags(entry('DBIT', '', '<RtrInf><Rsn><Cd>AM04</Cd></Rsn></RtrInf>')),
    ).toEqual([true]);
  });

  it('keeps ordinary debits, RvslInd false and credits unflagged', () => {
    expect(
      flags(
        entry('DBIT', '') +
          entry('DBIT', '<RvslInd>false</RvslInd>') +
          entry('CRDT', '<RvslInd>true</RvslInd>'),
      ),
    ).toEqual([false, false, false]);
  });
});

describe('parseCamt053 character encodings (AUT-2928)', () => {
  const NAME = 'Jürgen Müßig';
  const statement = (declaration: string, name = NAME) =>
    `${declaration}${VALID_CAMT053.slice(VALID_CAMT053.indexOf('<Document'))}`.replace(
      'Muster GmbH',
      name,
    );
  const declare = (encoding: string) =>
    `<?xml version="1.0" encoding="${encoding}"?>\n`;
  const remitter = (file: Buffer) =>
    parseCamt053(file).statements[0].entries[0].remitterName;
  /** Bytes of a single-byte charset; `special` lists characters that differ from Latin-1. */
  const singleByte = (xml: string, special: Record<string, number> = {}) =>
    Buffer.from([...xml].map((char) => special[char] ?? char.charCodeAt(0)));

  it('reads UTF-8', () => {
    expect(remitter(Buffer.from(statement(declare('UTF-8'))))).toBe(NAME);
  });

  it('reads UTF-8 with a byte order mark and without a declaration', () => {
    expect(remitter(Buffer.from(`\uFEFF${statement(declare('utf-8'))}`))).toBe(
      NAME,
    );
    expect(remitter(Buffer.from(statement('')))).toBe(NAME);
  });

  it('reads ISO-8859-1', () => {
    const file = singleByte(statement(declare('ISO-8859-1')));
    expect(remitter(file)).toBe(NAME);
  });

  it('reads ISO-8859-15', () => {
    const file = singleByte(statement(declare('ISO-8859-15'), `${NAME} € Š`), {
      '€': 0xa4,
      Š: 0xa6,
    });
    expect(remitter(file)).toBe(`${NAME} € Š`);
  });

  it('reads Windows-1252', () => {
    const file = singleByte(statement(declare('Windows-1252'), `${NAME} € Š`), {
      '€': 0x80,
      Š: 0x8a,
    });
    expect(remitter(file)).toBe(`${NAME} € Š`);
  });

  it.each([
    ['another charset', Buffer.from(statement(declare('KOI8-R')))],
    ['UTF-16', Buffer.from(`\uFEFF${statement(declare('UTF-16'))}`, 'utf16le')],
    ['UTF-16 without BOM', Buffer.from(statement(''), 'utf16le')],
    [
      'Latin-1 bytes declared as UTF-8',
      singleByte(statement(declare('UTF-8'))),
    ],
    ['Latin-1 bytes without declaration', singleByte(statement(''))],
  ])('rejects %s', (_label, file) => {
    expect(() => parseCamt053(file)).toThrow(Camt053EncodingError);
  });
});
