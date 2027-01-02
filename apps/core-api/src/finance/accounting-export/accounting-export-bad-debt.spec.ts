import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import { groupBookingRows } from './accounting-export-row-grouping.js';
import { resolveAccountingExportSerializer } from './accounting-export-serializer.registry.js';
import { withdrawAccountingExport } from './accounting-export-withdraw.js';
import { signedWriteOffAmount } from './accounting-export-write-off-ids.js';
import {
  exportFileFormat,
  readWrittenRows,
} from './accounting-export-written-rows.js';

const PROFILES = [
  ['ACP-DATEV-DE-EUR-1', 'EXTF-700-21-13', 'DE'],
  ['ACP-RZL-AT-EUR-1', 'RZL-FIBU-IMPORT-EURO-1', 'AT'],
  ['ACP-BMD-AT-EUR-1', 'BMD-NTCS-ASCII-IMPORT-ACP-DRAFT-1', 'AT'],
] as const;
type Profile = (typeof PROFILES)[number];

const RELEASE_FLAGS = [
  'ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED',
  'ACCOUNTING_EXPORT_BMD_SERIALIZER_ENABLED',
];
beforeAll(() => RELEASE_FLAGS.forEach((flag) => (process.env[flag] = 'true')));
afterAll(() => RELEASE_FLAGS.forEach((flag) => delete process.env[flag]));

const ACCOUNTS = {
  badDebtLossAccount: '6930',
  badDebtTaxAccounts: { vat20: '3520', vat10: '3510', margin: '3530' },
};
const paramsFor = (accounts: Record<string, unknown>) => ({
  ...accounts,
  rzl: { steuercodes: { vat20: '20' } },
  bmd: { steuercodes: { vat20: '20' } },
  datev: { writeSupplyPeriod: true },
});

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

function writeOff(
  country: string,
  overrides: Record<string, unknown> = {},
  line: Record<string, unknown> = {},
) {
  return {
    id: 'wo-1',
    invoice_id: 'inv-1',
    site_id: 'site-1',
    reason: 'INSOLVENCY',
    amount: new Prisma.Decimal('1200.00'),
    booked_on: day('2027-04-10'),
    uncollectible_on: day('2027-03-20'),
    reversed_on: null as Date | null,
    exported_at: null,
    invoice: {
      invoice_number: 'RE-1',
      snapshot: { supply_date_from: '2027-01-15' },
    },
    tax_lines: [
      {
        rate: '20.00',
        net: '1000.00',
        tax: '200.00',
        gross: '1200.00',
        margin: false,
        allocation: {
          revenueAccount: '4000',
          debtorAccount: '20001',
          taxMode: 'STANDARD',
          taxRate: '20.00',
          countryIso: country,
        },
        ...line,
      },
    ],
    ...overrides,
  };
}

const recovery = (country: string) =>
  writeOff(
    country,
    {
      id: 'rec-1',
      reason: 'RECOVERY',
      amount: new Prisma.Decimal('-600.00'),
      booked_on: day('2027-05-04'),
      uncollectible_on: null,
    },
    { net: '-500.00', tax: '-100.00', gross: '-600.00' },
  );

/** One company: `next` shows what no file holds yet, `deliver` writes it. */
function books([code, formatVersion]: Profile, rows: object[]) {
  const params = { current: paramsFor(ACCOUNTS) as Record<string, unknown> };
  const runs: Record<string, unknown>[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_target, model: string) => ({
        findMany: async () =>
          model === 'invoiceWriteOff'
            ? rows
            : model === 'accountingExport'
              ? runs
              : [],
      }),
    },
  );
  const next = async (month: string) =>
    (
      await loadAccountingExportCandidates(
        prisma as never,
        'tenant-1',
        'le-1',
        day(`2027-${month}-01`),
        day(`2027-${month}-28`),
        allocationRulesForProfile(code, params.current),
      )
    ).filter((candidate) => !candidate.alreadyExported);

  const deliver = async (month: string) => {
    const candidates = await next(month);
    expect(candidates.flatMap(({ blockers }) => blockers)).toEqual([]);
    const snapshot = {
      version: 1,
      profileCode: code,
      formatVersion,
      chart: 'SKR03',
      accountLength: 4,
      advisorNumber: '1',
      clientNumber: '1',
      fiscalYearStartMonth: 1,
      defaultDebtorAccount: null,
      serializerParams: params.current,
      isEnabled: true,
    };
    const { bytes } = resolveAccountingExportSerializer(code).serialize({
      profile: snapshot,
      dateFrom: `2027-${month}-01`,
      dateTo: `2027-${month}-28`,
      createdAt: day(`2027-${month}-28`),
      rows: groupBookingRows(
        candidates.flatMap((candidate) => candidate.rows),
        params.current,
      ),
    });
    runs.push({
      document_manifest: candidates.map(({ id, kind }) => ({ id, kind })),
      profile_snapshot: snapshot,
      file_bytes: bytes,
    });
    return readWrittenRows(exportFileFormat(code), bytes).map(
      (row) =>
        `${row.side} ${row.gross} ${row.account} ${row.counterAccount} ${row.text}`,
    );
  };
  return { params, next, deliver };
}

describe.each(PROFILES)('bad debt export with %s (AUT-4237)', (...row) => {
  const profile = row as Profile;
  const country = profile[2];
  const text = 'Forderungsverlust RE-1 20% USt 03/2027';

  it('writes loss and VAT correction as separate rows, once', async () => {
    const entity = books(profile, [writeOff(country)]);

    expect(await entity.deliver('04')).toEqual([
      `H 1000.00 20001 6930 ${text}`,
      `H 200.00 20001 3520 ${text}`,
    ]);
    expect(await entity.next('04')).toEqual([]);
  });

  it('writes the counter booking on the accounts of the delivered file', async () => {
    const row = writeOff(country);
    const entity = books(profile, [row]);
    await entity.deliver('04');

    entity.params.current = paramsFor({});
    row.reversed_on = day('2027-05-12');

    expect(await entity.deliver('05')).toEqual([
      `S 1000.00 20001 6930 Storno ${text}`,
      `S 200.00 20001 3520 Storno ${text}`,
    ]);
    expect(await entity.next('05')).toEqual([]);
  });

  it('books money received later on the debit side in the month of the payment', async () => {
    const entity = books(profile, [recovery(country)]);
    const [candidate] = await entity.next('05');

    expect(candidate).toMatchObject({ grossTotal: '600.00' });
    expect(candidate.rows[0]).toMatchObject({
      documentDate: '2027-05-04',
      taxPeriodDate: '2027-05-04',
    });
    expect(await entity.deliver('05')).toEqual([
      'S 500.00 20001 6930 Zahlungseingang ausgebucht RE-1 20%',
      'S 100.00 20001 3520 Zahlungseingang ausgebucht RE-1 20%',
    ]);
  });
});

describe('bad debt booking rows (AUT-4237)', () => {
  const datev = PROFILES[0];

  it('dates the VAT with the month of uncollectability', async () => {
    const [candidate] = await books(datev, [writeOff('DE')]).next('04');

    expect(candidate.grossTotal).toBe('-1200.00');
    expect(candidate.rows[0]).toMatchObject({
      documentDate: '2027-04-10',
      supplyDate: '2027-01-15',
      taxPeriodDate: '2027-03-20',
    });
  });

  it.each([
    ['a 0 % line', { rate: '0.00', net: '1200.00', tax: '0.00' }, ['6930']],
    [
      'a margin-scheme line',
      { net: '1180.00', tax: '20.00', margin: true },
      ['6930', '3530'],
    ],
  ])('books %s without a zero row', async (_name, line, accounts) => {
    const row = writeOff('DE', {}, line);
    if ('margin' in line) row.tax_lines[0].allocation.taxMode = 'MARGIN_SCHEME';
    const entity = books(datev, [row]);
    entity.params.current = {
      ...paramsFor(ACCOUNTS),
      marginScheme: { enabled: true, vatAccount: '1770' },
    };
    const [candidate] = await entity.next('04');

    expect(candidate.rows.map((row) => row.revenueAccount)).toEqual(accounts);
    expect(candidate.rows[0]).toMatchObject({ gross: line.net });
  });

  it('blocks the entry while an account is missing', async () => {
    const entity = books(datev, [writeOff('DE')]);
    entity.params.current = paramsFor({});
    const [candidate] = await entity.next('04');

    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers).toEqual([
      expect.objectContaining({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        documentKind: 'WRITE_OFF',
        message:
          'The export profile is missing the bad debt loss account and the bad debt VAT correction account for 20% VAT.',
      }),
    ]);
  });

  const mixedRates = () => {
    const row = writeOff('DE');
    const [line] = row.tax_lines;
    row.tax_lines.push({
      ...line,
      rate: '10.00',
      net: '100.00',
      tax: '10.00',
      gross: '110.00',
    });
    return row;
  };

  it('corrects the VAT of each rate on its own account and names the rate', async () => {
    const row = mixedRates();
    const entity = books(datev, [row]);

    expect(await entity.deliver('04')).toEqual([
      'H 1000.00 20001 6930 Forderungsverlust RE-1 20% USt 03/2027',
      'H 200.00 20001 3520 Forderungsverlust RE-1 20% USt 03/2027',
      'H 100.00 20001 6930 Forderungsverlust RE-1 10% USt 03/2027',
      'H 10.00 20001 3510 Forderungsverlust RE-1 10% USt 03/2027',
    ]);

    entity.params.current = paramsFor({
      badDebtLossAccount: '6999',
      badDebtTaxAccounts: { vat20: '3599', vat10: '3598' },
    });
    row.reversed_on = day('2027-05-12');

    expect(
      (await entity.deliver('05')).map((line) => line.split(' Storno')[0]),
    ).toEqual([
      'S 1000.00 20001 6930',
      'S 200.00 20001 3520',
      'S 100.00 20001 6930',
      'S 10.00 20001 3510',
    ]);
  });

  it('blocks an entry whose rate has no account although another rate has one', async () => {
    const entity = books(datev, [mixedRates()]);
    entity.params.current = paramsFor({
      ...ACCOUNTS,
      badDebtTaxAccounts: { vat20: '3520' },
    });
    const [candidate] = await entity.next('04');

    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers).toEqual([
      expect.objectContaining({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message:
          'The export profile is missing the bad debt VAT correction account for 10% VAT.',
      }),
    ]);
  });

  it('signs negative amounts for the sum of a run', () => {
    expect(signedWriteOffAmount('-600.00', false)).toBe('600.00');
    expect(signedWriteOffAmount('-600.00', true)).toBe('-600.00');
  });

  it('keeps the run of a write-off while a later file holds money received on it', async () => {
    const run = (id: string, documentId: string) => ({
      id,
      legal_entity_id: 'le-1',
      file_name: `${id}.csv`,
      withdrawn_at: null,
      createdAt: day('2027-04-28'),
      document_manifest: [{ id: documentId, kind: 'WRITE_OFF' }],
    });
    const tables: Record<string, unknown> = {
      $queryRaw: async () => [],
      accountingExport: {
        findFirstOrThrow: async () => run('april', 'wo-1'),
        findMany: async () => [run('may', 'rec-1')],
      },
      invoiceWriteOff: {
        findMany: async (args: {
          where: {
            invoice: { write_offs: { some: { id: { in: string[] } } } };
          };
        }) =>
          args.where.invoice.write_offs.some.id.in.includes('rec-1')
            ? [{ id: 'wo-1' }]
            : [],
      },
    };
    const tx = new Proxy(tables, {
      get: (target, model: string) =>
        target[model] ?? { findMany: async () => [] },
    });
    const prisma = {
      $transaction: (work: (db: unknown) => unknown) => work(tx),
    };

    await expect(
      withdrawAccountingExport(prisma as never, {} as never, {
        tenantId: 'tenant-1',
        userId: 'user-1',
        exportId: 'april',
        reason: 'NOT_IMPORTED',
      }),
    ).rejects.toMatchObject({
      response: { code: 'EXPORT_WITHDRAW_LATER_RUN_FIRST' },
    });
  });
});
