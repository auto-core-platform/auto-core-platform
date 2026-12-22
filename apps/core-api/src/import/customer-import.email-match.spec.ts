import { ImportRowAction } from '@prisma/client';
import { jest } from '@jest/globals';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  planCustomerDryRunRow,
  type CustomerMatchContext,
} from './customer-import.logic.js';
import { customerDisplayName } from './customer-import.email-match.js';
import { applySameCustomerChoices } from './customer-import.same-customer.js';
import type { NormalizedCustomerRow } from './import.types.js';

const EMAIL = 'familie.mayr@example.com';

function person(
  externalId: string,
  firstName: string,
  overrides: Partial<NormalizedCustomerRow> = {},
): NormalizedCustomerRow {
  return {
    external_id: externalId,
    type: 'PRIVATE',
    company_name: null,
    first_name: firstName,
    last_name: 'Mayr',
    email: EMAIL,
    phone: null,
    vat_id: null,
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: null,
    ...overrides,
  };
}

function record(id: string, firstName: string, email: string | null) {
  return {
    id,
    record: {
      type: 'PRIVATE',
      company_name: null,
      first_name: firstName,
      last_name: 'Mayr',
      email,
    },
  };
}

/** Tenant with Anna (K1) holding the family e-mail. */
function contextWithAnna(
  extraMappings: ReadonlyArray<[string, string]> = [],
): CustomerMatchContext {
  const anna = record('cust-anna', 'Anna', EMAIL);
  const bernd = record('cust-bernd', 'Bernd', null);
  return {
    mappingByExternalId: new Map([['K1', anna.id], ...extraMappings]),
    externalIdByEntityId: new Map([[anna.id, 'K1']]),
    customerByEmail: new Map([[EMAIL, anna]]),
    customerById: new Map([
      [anna.id, anna.record],
      [bernd.id, bernd.record],
    ]),
    duplicateNameKeys: new Set(),
    externalIdSeenInFile: new Map(),
    emailSeenInFile: new Map(),
    emailHoldersInFile: new Map(),
  };
}

describe('customer import shared e-mail (AUT-3476)', () => {
  it('never overwrites a customer of another name that only shares the e-mail', () => {
    const planned = planCustomerDryRunRow(
      1,
      person('K2', 'Bernd'),
      contextWithAnna(),
      { update_existing: true },
      [],
    );

    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.entity_id).toBeNull();
    expect(planned.warnings.map((w) => w.code)).toEqual([
      'CUSTOMER_EMAIL_IN_USE',
    ]);
    expect(planned.normalized).toMatchObject({
      first_name: 'Bernd',
      email: null,
      email_match: {
        name: 'Anna Mayr',
        external_id: 'K1',
        customer_id: 'cust-anna',
        selectable: true,
      },
    });
  });

  it('still adopts the customer when e-mail and name match', () => {
    const planned = planCustomerDryRunRow(
      1,
      person('K2', 'Anna', { phone: '123' }),
      contextWithAnna(),
      { update_existing: true },
      [],
    );

    expect(planned).toMatchObject({
      action: ImportRowAction.UPDATE,
      entity_id: 'cust-anna',
    });
    expect(planned.normalized).not.toHaveProperty('email_match');
    expect(planned.normalized).not.toHaveProperty('name_change');
  });

  it('reports old and new name when the customer number renames a customer', () => {
    const planned = planCustomerDryRunRow(
      1,
      person('K1', 'Anne'),
      contextWithAnna(),
      { update_existing: true },
      [],
    );

    expect(planned).toMatchObject({
      action: ImportRowAction.UPDATE,
      normalized: { name_change: { from: 'Anna Mayr', to: 'Anne Mayr' } },
    });
  });

  it('keeps a mapped own customer unchanged on a re-import instead of taking the shared e-mail', () => {
    const planned = planCustomerDryRunRow(
      1,
      person('K2', 'Bernd'),
      contextWithAnna([['K2', 'cust-bernd']]),
      { update_existing: true },
      [],
    );

    expect(planned).toMatchObject({
      action: ImportRowAction.SKIP,
      entity_id: 'cust-bernd',
      normalized: { email: null, email_match: { selectable: false } },
    });
  });

  it('names a company by its company name and leaves out name placeholders', () => {
    expect(
      customerDisplayName(
        person('K3', '-', { type: 'COMPANY', company_name: 'Mayr GmbH' }),
      ),
    ).toBe('Mayr GmbH');
    expect(customerDisplayName(person('K4', '-'))).toBe('Mayr');
  });
});

describe('applySameCustomerChoices (AUT-3476)', () => {
  const stored = {
    row_no: 3,
    normalized_json: {
      first_name: 'Bernd',
      email: null,
      email_match: {
        name: 'Anna Mayr',
        external_id: 'K1',
        email: EMAIL,
        customer_id: 'cust-anna',
        selectable: true,
      },
    },
  };

  async function run(options: Parameters<typeof applySameCustomerChoices>[3]) {
    const updateMany = jest.fn<(args: unknown) => Promise<unknown>>();
    const findMany = jest
      .fn<(args: unknown) => Promise<unknown>>()
      .mockResolvedValue([stored]);
    await applySameCustomerChoices(
      { importJobRow: { findMany, updateMany } } as unknown as PrismaService,
      'tenant-1',
      'job-1',
      options,
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
    expect(updateMany).toHaveBeenCalledTimes(1);
    return updateMany.mock.calls[0][0];
  }

  it('turns a chosen row into an update of the named customer, within the tenant', async () => {
    await expect(
      run({ update_existing: true, same_customer_row_numbers: [3] }),
    ).resolves.toMatchObject({
      where: { tenant_id: 'tenant-1', import_job_id: 'job-1', row_no: 3 },
      data: {
        action: ImportRowAction.UPDATE,
        entity_id: 'cust-anna',
        normalized_json: { email: EMAIL },
      },
    });
  });

  it('leaves the chosen customer untouched when existing records must not be updated', async () => {
    await expect(
      run({ same_customer_row_numbers: [3] }),
    ).resolves.toMatchObject({
      data: { action: ImportRowAction.SKIP, entity_id: 'cust-anna' },
    });
  });

  it('keeps a row without a choice as its own customer without the e-mail', async () => {
    await expect(run({ update_existing: true })).resolves.toMatchObject({
      data: {
        action: ImportRowAction.CREATE,
        entity_id: null,
        normalized_json: { email: null },
      },
    });
  });
});
