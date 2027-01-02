import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  bankRefLookupWhere,
  dedupeBankEntries,
  type ExistingBankBooking,
} from './bank-import-dedupe.js';
import { parseCamt053, type ParsedCamt053Entry } from './camt053.parser.js';

type Fee = { amount?: string; payee?: string; text?: string };

function ntry({ amount = '7.90', payee = 'Hausbank', text = 'Spesen' }: Fee) {
  return `<Ntry><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>DBIT</CdtDbtInd>
    <BookgDt><Dt>2026-12-01</Dt></BookgDt><NtryDtls><TxDtls>
    <RltdPties><Cdtr><Nm>${payee}</Nm></Cdtr></RltdPties>
    <RmtInf><Ustrd>${text}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
}

function parse(...statements: Fee[][]): ParsedCamt053Entry[] {
  const xml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>${statements
    .map(
      (fees, i) =>
        `<Stmt><Id>S${i}</Id><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>${fees.map(ntry).join('')}</Stmt>`,
    )
    .join('')}</BkToCstmrStmt></Document>`;
  return parseCamt053(xml).statements.flatMap((s) => s.entries);
}

function row(
  entry: ParsedCamt053Entry,
  overrides: Partial<ExistingBankBooking> = {},
): ExistingBankBooking {
  return {
    bank_ref: entry.bankRef,
    booking_date: new Date(`${entry.bookingDate}T00:00:00.000Z`),
    is_credit: entry.isCredit,
    amount: new Prisma.Decimal(entry.amount),
    currency: entry.currency,
    remitter_name: entry.remitterName,
    reference_text: entry.referenceText,
    ...overrides,
  };
}

/** A row imported before AUT-2929: its key ends in the position in that file. */
function positionRow(
  entry: ParsedCamt053Entry,
  position: number,
  overrides: Partial<ExistingBankBooking> = {},
) {
  return row(entry, {
    bank_ref: `DBIT-${entry.bookingDate}-${entry.amount}-EUR-${position}`,
    ...overrides,
  });
}

const fee = {};
const other = { amount: '12.00', text: 'Kontofuehrung' };

describe('AUT-2929 debit without bank reference', () => {
  it('gives the same key in another order and in another excerpt', () => {
    const first = parse([fee, other]);
    const stored = first.map((e) => row(e));
    expect(dedupeBankEntries(parse([other, fee]), stored).entries).toEqual([]);
    expect(dedupeBankEntries(parse([fee]), stored).entries).toEqual([]);
  });

  it('keeps two equal fees of one day as two entries, once', () => {
    const imported = dedupeBankEntries(parse([fee, fee]), []).entries;
    expect(imported).toHaveLength(2);
    const stored = imported.map((e) => row(e));
    expect(dedupeBankEntries(parse([fee, fee]), stored).entries).toEqual([]);
    expect(dedupeBankEntries(parse([fee]), stored).entries).toEqual([]);
  });

  it('separates fees by payee and purpose', () => {
    const entries = parse([fee, { payee: 'Andere Bank' }, { text: 'Porto' }]);
    expect(new Set(entries.map((e) => e.bankRef)).size).toBe(3);
  });

  it('counts per statement: two overlapping statements in one file hold one fee', () => {
    expect(dedupeBankEntries(parse([fee], [fee]), []).entries).toHaveLength(1);
  });

  it('recognises a row stored under the old position key', () => {
    const [entry] = parse([fee]);
    expect(
      dedupeBankEntries(parse([other, fee]), [positionRow(entry, 0)]).entries,
    ).toEqual([expect.objectContaining({ amount: '12.00' })]);
  });

  it('lets one old row stand for one of two equal fees', () => {
    const [entry] = parse([fee]);
    const result = dedupeBankEntries(parse([fee, fee]), [
      positionRow(entry, 3),
    ]);
    expect(result.entries).toHaveLength(1);
    expect(result.duplicateCount).toBe(1);
  });

  it('recognises an old row that stored another payee', () => {
    const [entry] = parse([fee]);
    const old = positionRow(entry, 0, { remitter_name: null });
    expect(dedupeBankEntries(parse([fee]), [old]).entries).toEqual([]);
  });

  it.each([
    ['umlauts read as U+FFFD', 'Kontof\uFFFDhrung', 'Kontoführung'],
    ['reordered collective purposes', 'Rg 1 / Rg 2', 'Rg 2 / Rg 1'],
  ])('recognises an old row with %s', (_case, storedText, text) => {
    const [entry] = parse([{ text }]);
    const old = positionRow(entry, 0, { reference_text: storedText });
    expect(dedupeBankEntries(parse([{ text }]), [old]).entries).toEqual([]);
  });

  it.each([
    ['one old row', [0], [[fee], [fee]], 0],
    ['two old rows and a third fee', [0, 1], [[fee], [fee, fee]], 0],
    ['one old row and a second fee', [0], [[fee], [fee, fee]], 1],
  ])(
    'counts overlapping statements of one file against %s',
    (_case, positions, statements, added) => {
      const [entry] = parse([fee]);
      const old = positions.map((position) => positionRow(entry, position));
      expect(dedupeBankEntries(parse(...statements), old).entries).toHaveLength(
        added,
      );
    },
  );

  it('keeps a booking that differs from the old row in its purpose', () => {
    const [entry] = parse([fee]);
    const result = dedupeBankEntries(parse([{ text: 'Porto' }]), [
      positionRow(entry, 0),
    ]);
    expect(result.entries).toHaveLength(1);
  });

  it('looks up old position keys only for days with a missing reference', () => {
    expect(bankRefLookupWhere(parse([fee]))[1]).toEqual({
      bank_ref: { startsWith: 'DBIT-' },
      booking_date: { in: [new Date('2026-12-01T00:00:00.000Z')] },
    });
  });

  describe('collective booking', () => {
    const tx = (amount: string | null, payee: string, text?: string) =>
      `<TxDtls>${amount ? `<AmtDtls><TxAmt><Amt Ccy="EUR">${amount}</Amt></TxAmt></AmtDtls>` : ''}
       <RltdPties><Cdtr><Nm>${payee}</Nm></Cdtr></RltdPties>
       ${text ? `<RmtInf><Ustrd>${text}</Ustrd></RmtInf>` : ''}</TxDtls>`;
    const collective = (...parts: string[]) =>
      parseCamt053(`<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>
        <Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
        <Ntry><Amt Ccy="EUR">30.00</Amt><CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><Dt>2026-12-01</Dt></BookgDt><NtryDtls>${parts.join('')}</NtryDtls></Ntry>
        </Stmt></BkToCstmrStmt></Document>`).statements[0].entries;

    it('keeps the keys of the payments when the bank reorders them', () => {
      const stored = collective(tx('10.00', 'A'), tx('20.00', 'B'));
      const again = collective(tx('20.00', 'B'), tx('10.00', 'A'));
      expect(
        dedupeBankEntries(
          again,
          stored.map((e) => row(e)),
        ).entries,
      ).toEqual([]);
    });

    it.each([
      ['the payee of a payment', 'A'],
      ['no payee', null],
      ['the own company as payee', 'Eigene Firma GmbH'],
    ])(
      'skips the payments when an old row of the whole booking has %s',
      (_case, payee) => {
        const parts = collective(
          tx('10.00', 'A', 'Rg 1'),
          tx('20.00', 'B', 'Rg 2'),
        );
        const whole = positionRow(parts[0], 0, {
          amount: new Prisma.Decimal('30.00'),
          bank_ref: 'DBIT-2026-12-01-30.00-EUR-0',
          remitter_name: payee,
        });
        expect(dedupeBankEntries(parts, [whole]).entries).toEqual([]);
      },
    );

    it('recognises an old row with the first purpose of an unsplit booking', () => {
      // No single amounts: the booking stays one entry with both purposes.
      const entries = collective(tx(null, 'A', 'Rg 1'), tx(null, 'B', 'Rg 2'));
      expect(entries[0].referenceText).toBe('Rg 1 / Rg 2');
      const old = positionRow(entries[0], 0, {
        reference_text: 'Rg 1',
        remitter_name: null,
      });
      expect(dedupeBankEntries(entries, [old]).entries).toEqual([]);
    });
  });
});
