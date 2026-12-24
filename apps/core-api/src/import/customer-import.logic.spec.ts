import { ImportRowAction } from '@prisma/client';
import type { ImportRowIssue } from './import.types.js';
import {
  normalizeCustomerRow,
  planCustomerDryRunRow,
  markPayerWithEarlierDependents,
  warnOnBillToChain,
  warnOnUnknownBillTo,
} from './customer-import.logic.js';

const mapping = {
  external_id: 'Kunden-Nr',
  type: 'Typ',
  first_name: 'Vorname',
  last_name: 'Nachname',
  email: 'E-Mail',
  vat_id: 'UID',
  address_country: 'Land',
};

describe('customer-import.logic', () => {
  it.each([
    ['AT', ' atu 1234 5678 ', 'ATU12345678'],
    ['DE', ' de 123 456 789 ', 'DE123456789'],
    ['', 'ATU12345678', 'ATU12345678'],
    ['', 'DE123456789', 'DE123456789'],
    ['CH', 'invalid', 'INVALID'],
  ])(
    'preserves VAT for country %p and value %p',
    (country, vatId, expected) => {
      const result = normalizeCustomerRow(
        {
          'Kunden-Nr': 'fixture-1',
          Vorname: 'Demo',
          Nachname: 'Person',
          Land: country,
          UID: vatId,
        },
        mapping,
        {},
      );
      expect(result.row?.vat_id).toBe(expected);
      expect(result.issues).toEqual([]);
      expect(result.warnings).toEqual([]);
    },
  );

  it.each(['AT', 'DE', ''])(
    'rejects invalid VAT for %p in strict mode',
    (country) => {
      const result = normalizeCustomerRow(
        {
          'Kunden-Nr': 'fixture-1',
          Vorname: 'Demo',
          Nachname: 'Person',
          Land: country,
          UID: 'invalid',
        },
        mapping,
        { invalid_vat_as_error: true },
      );
      expect(result.issues).toContainEqual({
        code: 'CUSTOMER_VAT_ID_INVALID',
        message: 'vat_id is not a valid AT/DE VAT identifier format',
        field: 'vat_id',
      });
      expect(result.warnings).toEqual([]);
    },
  );

  it('drops invalid VAT without a country with the legacy warning', () => {
    const result = normalizeCustomerRow(
      {
        'Kunden-Nr': 'fixture-1',
        Vorname: 'Demo',
        Nachname: 'Person',
        UID: 'invalid',
      },
      mapping,
      {},
    );
    expect(result.row?.vat_id).toBeNull();
    expect(result.warnings).toContainEqual({
      code: 'CUSTOMER_VAT_ID_INVALID',
      message:
        'vat_id is not a valid AT/DE VAT identifier format; imported without UID',
      field: 'vat_id',
    });
  });

  it('flags invalid AT UID as warning by default', () => {
    const result = normalizeCustomerRow(
      {
        'Kunden-Nr': '1001',
        Typ: 'PRIVATE',
        Vorname: 'Max',
        Nachname: 'Muster',
        UID: 'bad',
        Land: 'AT',
      },
      mapping,
      {},
    );
    expect(result.row?.vat_id).toBeNull();
    expect(
      result.warnings.some((w) => w.code === 'CUSTOMER_VAT_ID_INVALID'),
    ).toBe(true);
  });

  it('rejects a row without first name, last name and company', () => {
    const result = normalizeCustomerRow(
      { 'Kunden-Nr': 'ALT-1006', Typ: 'COMPANY', Land: 'AT' },
      mapping,
      {},
    );
    expect(result.row).toBeNull();
    expect(result.issues.map((i) => i.code)).toEqual([
      'IMPORT_CUSTOMER_NAME_REQUIRED',
    ]);
  });

  it('keeps a company-only row valid without placeholder names', () => {
    const result = normalizeCustomerRow(
      { 'Kunden-Nr': '1', Typ: 'Firma', Firma: 'Muster GmbH' },
      { ...mapping, company_name: 'Firma' },
      {},
    );
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({
      type: 'COMPANY',
      company_name: 'Muster GmbH',
      first_name: '',
      last_name: '',
    });
  });

  // company, first, last -> stored company, first, last
  it.each([
    ['Muster GmbH', 'Muster GmbH', 'muster gmbh', 'Muster GmbH', '', ''],
    ['Muster GmbH', '', 'Muster GmbH', 'Muster GmbH', '', ''],
    ['Muster GmbH', '-', 'Berger', 'Muster GmbH', '', 'Berger'],
    ['Muster GmbH', 'Eva', 'Berger', 'Muster GmbH', 'Eva', 'Berger'],
    ['', 'Huber GmbH', 'Huber GmbH', 'Huber GmbH', '', ''],
    ['', '', 'Huber', 'Huber', '', ''],
    ['', 'Eva', 'Berger', null, 'Eva', 'Berger'],
  ])(
    'reads a company row (%p, %p, %p) without inventing a contact person',
    (company, first, last, storedCompany, storedFirst, storedLast) => {
      const result = normalizeCustomerRow(
        {
          'Kunden-Nr': '1',
          Typ: 'Firma',
          Firma: company,
          Vorname: first,
          Nachname: last,
        },
        { ...mapping, company_name: 'Firma' },
        {},
      );
      expect(result.row).toMatchObject({
        company_name: storedCompany,
        first_name: storedFirst,
        last_name: storedLast,
      });
    },
  );

  it.each(['Gewerbe', 'GmbH', 'K'])(
    'warns on unknown customer type %p instead of silently using private',
    (typ) => {
      const result = normalizeCustomerRow(
        { 'Kunden-Nr': '1', Typ: typ, Vorname: 'Max', Nachname: 'Muster' },
        mapping,
        {},
      );
      expect(result.warnings.map((w) => w.code)).toContain(
        'IMPORT_CUSTOMER_TYPE_UNKNOWN',
      );
    },
  );

  it.each(['', 'Privat', 'PRIVATE'])(
    'does not warn on empty or known private type %p',
    (typ) => {
      const result = normalizeCustomerRow(
        { 'Kunden-Nr': '1', Typ: typ, Vorname: 'Max', Nachname: 'Muster' },
        mapping,
        {},
      );
      expect(result.warnings.map((w) => w.code)).not.toContain(
        'IMPORT_CUSTOMER_TYPE_UNKNOWN',
      );
    },
  );

  it('plans CREATE when no mapping or email match exists', () => {
    const row = normalizeCustomerRow(
      {
        'Kunden-Nr': '2002',
        Vorname: 'Erika',
        Nachname: 'Demo',
        'E-Mail': 'erika@example.com',
      },
      mapping,
      {},
    ).row!;
    const planned = planCustomerDryRunRow(
      1,
      row,
      {
        mappingByExternalId: new Map(),
        customerByEmail: new Map(),
        customerById: new Map(),
        duplicateNameKeys: new Set(),
        externalIdSeenInFile: new Map(),
        emailSeenInFile: new Map(),
        emailHoldersInFile: new Map(),
      },
      {},
      [],
    );
    expect(planned.action).toBe(ImportRowAction.CREATE);
  });

  it('does not warn on possible duplicate for a unique new name', () => {
    const row = normalizeCustomerRow(
      {
        'Kunden-Nr': '3003',
        Vorname: 'Unique',
        Nachname: 'Person',
      },
      mapping,
      {},
    ).row!;
    const planned = planCustomerDryRunRow(
      1,
      row,
      {
        mappingByExternalId: new Map(),
        customerByEmail: new Map(),
        customerById: new Map(),
        duplicateNameKeys: new Set(),
        externalIdSeenInFile: new Map(),
        emailSeenInFile: new Map(),
        emailHoldersInFile: new Map(),
      },
      {},
      [],
    );
    expect(
      planned.warnings.some((w) => w.code === 'IMPORT_POSSIBLE_DUPLICATE'),
    ).toBe(false);
  });

  it('errors on duplicate external_id in one file', () => {
    const context = {
      mappingByExternalId: new Map(),
      customerByEmail: new Map(),
      customerById: new Map(),
      duplicateNameKeys: new Set<string>(),
      externalIdSeenInFile: new Map([['dup', 1]]),
      emailSeenInFile: new Map(),
      emailHoldersInFile: new Map(),
    };
    const row = normalizeCustomerRow(
      {
        'Kunden-Nr': 'dup',
        Vorname: 'A',
        Nachname: 'B',
      },
      mapping,
      {},
    ).row!;
    const planned = planCustomerDryRunRow(2, row, context, {}, []);
    expect(planned.action).toBe(ImportRowAction.ERROR);
    expect(planned.errors[0]?.code).toBe(
      'IMPORT_DUPLICATE_EXTERNAL_ID_IN_FILE',
    );
  });

  it('ignores consent columns with warning', () => {
    const result = normalizeCustomerRow(
      {
        'Kunden-Nr': '1',
        Vorname: 'A',
        Nachname: 'B',
        newsletter: 'yes',
      },
      mapping,
      {},
    );
    expect(
      result.warnings.some((w) => w.code === 'IMPORT_CONSENT_COLUMN_IGNORED'),
    ).toBe(true);
  });

  describe('GDPR activity filter (AUT-632)', () => {
    const gdprMapping = {
      ...mapping,
      last_activity_date: 'Letzte Aktivität',
      has_open_matters: 'Offene Vorgänge',
      privacy_objection: 'Widerspruch',
      mail_stop: 'Werbesperre',
      anonymized: 'Anonymisiert',
    };

    const emptyContext = () => ({
      mappingByExternalId: new Map<string, string>(),
      customerByEmail: new Map<
        string,
        { id: string; record: Record<string, unknown> }
      >(),
      customerById: new Map<string, Record<string, unknown>>(),
      duplicateNameKeys: new Set<string>(),
      externalIdSeenInFile: new Map<string, number>(),
      emailSeenInFile: new Map<string, number>(),
      emailHoldersInFile: new Map(),
    });

    it.each([
      ['2019-01-01', 'false', ImportRowAction.CREATE, true],
      ['2023-11-01', 'false', ImportRowAction.CREATE, true],
      ['2023-11-02', 'false', ImportRowAction.CREATE, false],
      ['2018-12-31', 'false', ImportRowAction.SKIP, false],
      ['', 'false', ImportRowAction.SKIP, false],
      ['2010-01-01', 'true', ImportRowAction.CREATE, true],
      ['', 'true', ImportRowAction.CREATE, true],
    ])(
      'plans %s (open_matters=%s) at cutover 2026-11-01 as %s (restricted=%s)',
      (lastActivity, openMatters, expectedAction, expectedRestricted) => {
        const options = {
          gdpr_activity_filter: true,
          cutover_date: '2026-11-01',
        };
        const normalized = normalizeCustomerRow(
          {
            'Kunden-Nr': 'c-1',
            Vorname: 'Max',
            Nachname: 'Muster',
            'Letzte Aktivität': lastActivity,
            'Offene Vorgänge': openMatters,
          },
          gdprMapping,
          options,
        );
        const planned = planCustomerDryRunRow(
          1,
          normalized.row!,
          emptyContext(),
          options,
          normalized.warnings,
        );
        expect(planned.action).toBe(expectedAction);
        if (expectedAction === ImportRowAction.SKIP) {
          expect(planned.warnings).toContainEqual(
            expect.objectContaining({ code: 'IMPORT_CUSTOMER_GDPR_INACTIVE' }),
          );
        } else {
          expect(planned.normalized?.legacy_restricted).toBe(
            expectedRestricted,
          );
        }
      },
    );

    it('clamps Feb 29 cutover to Feb 28 when computing 3-year restriction threshold', () => {
      const options = {
        gdpr_activity_filter: true,
        cutover_date: '2024-02-29',
      };
      const restrictedRow = normalizeCustomerRow(
        {
          'Kunden-Nr': 'c-feb28',
          Vorname: 'A',
          Nachname: 'B',
          'Letzte Aktivität': '2021-02-28',
          'Offene Vorgänge': 'false',
        },
        gdprMapping,
        options,
      ).row!;
      const activeRow = normalizeCustomerRow(
        {
          'Kunden-Nr': 'c-mar01',
          Vorname: 'A',
          Nachname: 'B',
          'Letzte Aktivität': '2021-03-01',
          'Offene Vorgänge': 'false',
        },
        gdprMapping,
        options,
      ).row!;
      expect(
        planCustomerDryRunRow(1, restrictedRow, emptyContext(), options, [])
          .normalized?.legacy_restricted,
      ).toBe(true);
      expect(
        planCustomerDryRunRow(2, activeRow, emptyContext(), options, [])
          .normalized?.legacy_restricted,
      ).toBe(false);
    });

    it('always skips anonymized rows before identity validation even when filter is off', () => {
      const options = { gdpr_activity_filter: false };
      const normalized = normalizeCustomerRow(
        {
          Anonymisiert: 'true',
          'Letzte Aktivität': '2026-10-01',
        },
        gdprMapping,
        options,
      );
      expect(normalized.issues).toEqual([]);
      const planned = planCustomerDryRunRow(
        1,
        normalized.row!,
        emptyContext(),
        options,
        normalized.warnings,
      );
      expect(planned.action).toBe(ImportRowAction.SKIP);
      expect(planned.warnings).toContainEqual(
        expect.objectContaining({ code: 'IMPORT_CUSTOMER_ANONYMIZED' }),
      );
    });

    it('imports old inactive customers without skipping when gdpr_activity_filter is false', () => {
      const options = {
        gdpr_activity_filter: false,
        cutover_date: '2026-11-01',
      };
      const normalized = normalizeCustomerRow(
        {
          'Kunden-Nr': 'c-old',
          Vorname: 'Old',
          Nachname: 'Customer',
          'Letzte Aktivität': '2010-01-01',
          'Offene Vorgänge': 'false',
        },
        gdprMapping,
        options,
      );
      const planned = planCustomerDryRunRow(
        1,
        normalized.row!,
        emptyContext(),
        options,
        normalized.warnings,
      );
      expect(planned.action).toBe(ImportRowAction.CREATE);
      expect(planned.normalized?.legacy_restricted).toBeUndefined();
    });

    it('never imports personal data columns (DOB, SSN, bank account, marital status, children, hobbies, profession)', () => {
      const normalized = normalizeCustomerRow(
        {
          'Kunden-Nr': 'c-personal',
          Vorname: 'Erika',
          Nachname: 'Muster',
          date_of_birth: '1980-05-01',
          social_security_number: '1234010580',
          bank_account: 'AT611904300234573201',
          iban: 'AT611904300234573201',
          marital_status: 'married',
          children: '2',
          hobbies: 'skiing',
          profession: 'engineer',
          'Letzte Aktivität': '2026-01-01',
        },
        gdprMapping,
        { gdpr_activity_filter: true, cutover_date: '2026-11-01' },
      );
      const planned = planCustomerDryRunRow(
        1,
        normalized.row!,
        emptyContext(),
        { gdpr_activity_filter: true, cutover_date: '2026-11-01' },
        normalized.warnings,
      );
      expect(planned.action).toBe(ImportRowAction.CREATE);
      expect(planned.normalized).not.toHaveProperty('children');
      const serialized = JSON.stringify(planned.normalized);
      for (const forbidden of [
        '1980-05-01',
        '1234010580',
        'AT611904300234573201',
        'married',
        'skiing',
        'engineer',
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });
  });

  describe('bill_to_external_id (AUT-1171)', () => {
    const billToMapping = { ...mapping, bill_to_external_id: 'Zahler' };
    const record = (billTo: string, id = 'fixture-1') => ({
      'Kunden-Nr': id,
      Vorname: 'Demo',
      Nachname: 'Person',
      Zahler: billTo,
    });
    const context = (known: string[] = [], inFile: string[] = []) => ({
      mappingByExternalId: new Map(known.map((id) => [id, `entity-${id}`])),
      customerByEmail: new Map(),
      customerById: new Map(),
      duplicateNameKeys: new Set<string>(),
      externalIdSeenInFile: new Map<string, number>(),
      emailSeenInFile: new Map<string, number>(),
      emailHoldersInFile: new Map(),
      fileExternalIds: new Set(inFile),
    });

    it('keeps the bill-to id on the normalized row and plans it into the payload', () => {
      const row = normalizeCustomerRow(
        record('payer-1'),
        billToMapping,
        {},
      ).row!;
      expect(row.bill_to_external_id).toBe('payer-1');
      const planned = planCustomerDryRunRow(
        1,
        row,
        context([], ['payer-1']),
        {},
        [],
      );
      expect(planned.action).toBe(ImportRowAction.CREATE);
      expect(planned.normalized).toMatchObject({
        bill_to_external_id: 'payer-1',
      });
    });

    it('resolves a payer from the file or an earlier import without a warning', () => {
      const row = normalizeCustomerRow(
        record('payer-1'),
        billToMapping,
        {},
      ).row!;
      for (const ctx of [context([], ['payer-1']), context(['payer-1'])]) {
        const warnings: never[] = [];
        expect(warnOnUnknownBillTo(row, ctx, warnings)).toBe(row);
        expect(warnings).toEqual([]);
      }
    });

    it('warns and drops an unknown bill-to id', () => {
      const row = normalizeCustomerRow(
        record('missing'),
        billToMapping,
        {},
      ).row!;
      const warnings: ImportRowIssue[] = [];
      const result = warnOnUnknownBillTo(row, context(), warnings);
      expect(result.bill_to_external_id).toBeUndefined();
      expect(warnings).toEqual([
        expect.objectContaining({
          code: 'CUSTOMER_BILL_TO_EXTERNAL_ID_UNKNOWN',
          field: 'bill_to_external_id',
        }),
      ]);
    });

    it('rejects a customer as its own bill-to', () => {
      const result = normalizeCustomerRow(
        record('fixture-1'),
        billToMapping,
        {},
      );
      expect(result.row).toBeNull();
      expect(result.issues).toContainEqual(
        expect.objectContaining({ code: 'CUSTOMER_BILL_TO_SELF' }),
      );
    });

    it.each([
      [
        'a payer with a bill-to in the file',
        { fileBillToById: new Map([['payer-1', 'q']]) },
      ],
      [
        'an earlier imported payer with a bill-to',
        {
          mappingByExternalId: new Map([['payer-1', 'e1']]),
          customerById: new Map([['e1', { bill_to_external_id: 'q' }]]),
        },
      ],
    ])('warns and drops the bill-to for %s (chain)', (_label, extra) => {
      const row = normalizeCustomerRow(
        record('payer-1'),
        billToMapping,
        {},
      ).row!;
      const warnings: ImportRowIssue[] = [];
      const result = warnOnBillToChain(
        row,
        { ...context(), ...extra } as never,
        warnings,
      );
      expect(result.bill_to_external_id).toBeUndefined();
      expect(warnings).toEqual([
        expect.objectContaining({ code: 'CUSTOMER_BILL_TO_CHAIN' }),
      ]);
    });

    it('keeps a bill-to whose payer has none', () => {
      const row = normalizeCustomerRow(
        record('payer-1'),
        billToMapping,
        {},
      ).row!;
      const warnings: ImportRowIssue[] = [];
      expect(warnOnBillToChain(row, context(['payer-1']), warnings)).toBe(row);
      expect(warnings).toEqual([]);
    });

    it('flags a payer that earlier rows point at, and only then', () => {
      const payer = normalizeCustomerRow(
        record('', 'payer-1'),
        billToMapping,
        {},
      ).row!;
      const flagged = {
        ...context(),
        payersWithEarlierDependents: new Set(['payer-1']),
      };
      expect(
        markPayerWithEarlierDependents(payer, flagged)
          .has_deferred_bill_to_dependents,
      ).toBe(true);
      expect(
        markPayerWithEarlierDependents(payer, context())
          .has_deferred_bill_to_dependents,
      ).toBeUndefined();
    });

    it('is unchanged without the column', () => {
      const row = normalizeCustomerRow(record('payer-1'), mapping, {}).row!;
      expect(row.bill_to_external_id).toBeUndefined();
    });
  });
});
