import { ImportJobStatus, ImportRowAction, type Prisma } from '@prisma/client';
import { jest } from '@jest/globals';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  planCustomerDryRunRow,
  type CustomerMatchContext,
} from './customer-import.logic.js';
import { customerDisplayName } from './customer-import.email-match.js';
import { applySameCustomerChoices } from './customer-import.same-customer.js';
import { IMPORT_ENTITY_TYPE_REGISTRY } from './import-entity-type.registry.js';
import { lockForBackgroundApply } from './import-job.store.apply-lock.js';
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
      further_phones: [],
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
    customerByEmail: new Map([[EMAIL, [anna]]]),
    customerById: new Map([
      [anna.id, anna.record],
      [bernd.id, bernd.record],
    ]),
    duplicateNameKeys: new Set(),
    externalIdSeenInFile: new Map(),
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
      email: EMAIL,
      email_match: {
        name: 'Anna Mayr',
        external_id: 'K1',
        customer_id: 'cust-anna',
        selectable: true,
      },
    });
  });

  it('still adopts the customer when e-mail and name match', () => {
    const context = contextWithAnna();
    context.mappingByExternalId.clear();
    const planned = planCustomerDryRunRow(
      1,
      person('K2', 'Anna', { phone: '123' }),
      { ...context, externalIdByEntityId: new Map() },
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

  it('AUT-4311: does not adopt a namesake known under another customer number', () => {
    const planned = planCustomerDryRunRow(
      1,
      person('K2', 'Anna'),
      contextWithAnna(),
      { update_existing: true },
      [],
    );

    expect(planned).toMatchObject({
      action: ImportRowAction.CREATE,
      entity_id: null,
      normalized: { email: EMAIL },
    });
  });

  it('AUT-4311: picks none of two namesakes on one address', () => {
    const context = contextWithAnna();
    context.mappingByExternalId.clear();
    context.customerByEmail.set(EMAIL, [
      record('cust-anna', 'Anna', EMAIL),
      record('cust-anna-2', 'Anna', EMAIL),
    ]);

    const planned = planCustomerDryRunRow(
      1,
      person('K9', 'Anna'),
      { ...context, externalIdByEntityId: new Map() },
      { update_existing: true },
      [],
    );

    expect(planned).toMatchObject({
      action: ImportRowAction.ERROR,
      entity_id: null,
      errors: [{ code: 'IMPORT_CUSTOMER_MATCH_AMBIGUOUS' }],
    });
  });

  it('AUT-4311: adopts the namesake among several holders and no second row takes it over', () => {
    const context = contextWithAnna();
    context.mappingByExternalId.clear();
    context.customerByEmail.set(EMAIL, [
      record('cust-anna', 'Anna', EMAIL),
      record('cust-bernd', 'Bernd', EMAIL),
    ]);
    const plan = (rowNo: number, externalId: string) =>
      planCustomerDryRunRow(
        rowNo,
        person(externalId, 'Anna', { phone: '1' }),
        { ...context, externalIdByEntityId: new Map() },
        { update_existing: true },
        [],
      );
    context.matchedByEmailInFile = new Set();

    expect(plan(1, 'K7')).toMatchObject({ entity_id: 'cust-anna' });
    expect(plan(2, 'K8').action).toBe(ImportRowAction.ERROR);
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

  it('AUT-4311: writes the shared e-mail to the mapped customer only', () => {
    const planned = planCustomerDryRunRow(
      1,
      person('K2', 'Bernd'),
      contextWithAnna([['K2', 'cust-bernd']]),
      { update_existing: true },
      [],
    );

    expect(planned).toMatchObject({
      action: ImportRowAction.UPDATE,
      entity_id: 'cust-bernd',
      normalized: { email: EMAIL },
    });
    expect(planned.normalized).not.toHaveProperty('email_match');
    expect(planned.warnings.map((w) => w.code)).toEqual([
      'CUSTOMER_EMAIL_IN_USE',
    ]);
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

describe('customer import: who claims an e-mail (AUT-3476)', () => {
  const FAMILY = 'neu@example.com';

  it.each([
    ['update off, holder without e-mail', {}, null, false],
    ['update off, holder with another e-mail', {}, 'alt@example.com', false],
    [
      'fill empty only, holder with another e-mail',
      { update_existing: true, fill_empty_only: true },
      'alt@example.com',
      false,
    ],
    [
      'fill empty only, holder without e-mail',
      { update_existing: true, fill_empty_only: true },
      null,
      true,
    ],
    ['update on', { update_existing: true }, 'alt@example.com', true],
  ])('%s', (_case, options, storedEmail, reportedShared) => {
    const anna = record('cust-anna', 'Anna', storedEmail);
    const context = contextWithAnna();
    context.customerById.set(anna.id, anna.record);
    context.customerByEmail.clear();

    planCustomerDryRunRow(
      1,
      person('K1', 'Anna', { email: FAMILY }),
      context,
      options,
      [],
    );
    const bernd = planCustomerDryRunRow(
      2,
      person('K2', 'Bernd', { email: FAMILY }),
      context,
      options,
      [],
    );

    expect(bernd.action).toBe(ImportRowAction.CREATE);
    expect(bernd.normalized).toMatchObject({ email: FAMILY });
    expect(bernd.warnings.some((w) => w.code === 'CUSTOMER_EMAIL_IN_USE')).toBe(
      reportedShared,
    );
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
      {
        importJobRow: { findMany, updateMany },
      } as unknown as Prisma.TransactionClient,
      'tenant-1',
      'job-1',
      options,
    );
    return { findMany, updateMany };
  }

  it('turns a chosen row into an update of the named customer, within the tenant', async () => {
    const { findMany, updateMany } = await run({
      update_existing: true,
      same_customer_row_numbers: [3],
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          row_no: { in: [3] },
        }),
      }),
    );
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: 'tenant-1', import_job_id: 'job-1', row_no: 3 },
      data: {
        action: ImportRowAction.UPDATE,
        entity_id: 'cust-anna',
        normalized_json: { email: EMAIL },
      },
    });
  });

  it('leaves the chosen customer untouched when existing records must not be updated', async () => {
    const { updateMany } = await run({ same_customer_row_numbers: [3] });

    expect(updateMany.mock.calls[0][0]).toMatchObject({
      data: { action: ImportRowAction.SKIP, entity_id: 'cust-anna' },
    });
  });

  it('neither reads nor writes rows without a choice', async () => {
    const { findMany, updateMany } = await run({ update_existing: true });

    expect(findMany).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('same-customer choices and the apply lock (AUT-3476)', () => {
  async function lock(status: ImportJobStatus, lockedRows: number) {
    const tx = {
      importJob: {
        findFirst: jest
          .fn<() => Promise<unknown>>()
          .mockResolvedValue({ status, options_json: {}, updatedAt: null }),
        updateMany: jest
          .fn<() => Promise<unknown>>()
          .mockResolvedValue({ count: lockedRows }),
      },
      // Stops the lock transaction right after the hook.
      $queryRaw: jest.fn<() => Promise<never>>().mockRejectedValue(new Error()),
      $executeRaw: jest
        .fn<() => Promise<never>>()
        .mockRejectedValue(new Error()),
    };
    const onDryRunLocked = jest.fn<() => Promise<void>>();
    await lockForBackgroundApply(
      {
        $transaction: (work: (client: unknown) => unknown) => work(tx),
      } as unknown as PrismaService,
      'tenant-1',
      'job-1',
      {},
      { rows: 1, create: 1, update: 0, skip: 0, error: 0 },
      IMPORT_ENTITY_TYPE_REGISTRY.CUSTOMER.applyOrder,
      onDryRunLocked,
    ).catch(() => undefined);
    return { tx, onDryRunLocked };
  }

  it('writes them after a dry run was locked', async () => {
    const { tx, onDryRunLocked } = await lock(ImportJobStatus.DRY_RUN_DONE, 1);

    expect(onDryRunLocked).toHaveBeenCalledWith(tx);
  });

  it.each([
    [ImportJobStatus.APPLYING, 0],
    [ImportJobStatus.DRY_RUN_DONE, 0],
    [ImportJobStatus.FAILED, 1],
  ])(
    'does not touch rows when a late second apply finds the job %s (%i locked)',
    async (status, lockedRows) => {
      const { onDryRunLocked } = await lock(status, lockedRows);

      expect(onDryRunLocked).toHaveBeenCalledTimes(0);
    },
  );
});
