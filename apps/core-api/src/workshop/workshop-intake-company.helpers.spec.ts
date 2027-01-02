import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';
import { computeCustomerId } from './workshop-intake-vehicle.helpers.js';

const company = {
  id: 'c-firm',
  type: 'COMPANY',
  first_name: '',
  last_name: '',
  company_name: 'Müller Bau GmbH',
  phone: null,
  vat_id: 'ATU 12345678',
};

const dto = (extra: Partial<RegisterIntakeDto> = {}) =>
  asFake<RegisterIntakeDto>({
    customerType: 'COMPANY',
    companyName: 'Mueller Bau GmbH',
    addressStreet: 'Werkstraße 1',
    addressZip: '1010',
    addressCity: 'Wien',
    ...extra,
  });

type Row = Record<string, string | null>;
type Where = {
  type?: string;
  email?: { equals: string };
  company_name?: { in: string[] };
  vat_id?: unknown;
  phone?: unknown;
};

const lower = (value: string | null) => (value ?? '').toLowerCase();

/** Answers each lookup by its `where`, so the order of the checks shows. */
function rowsFor(rows: Row[], where: Where): Row[] {
  if (where.email) {
    const email = where.email.equals.toLowerCase();
    return rows.filter((row) => lower(row.email) === email);
  }
  if (where.company_name) {
    const names = where.company_name.in.map((name) => name.toLowerCase());
    return rows.filter(
      (row) =>
        row.type === where.type && names.includes(lower(row.company_name)),
    );
  }
  if (where.vat_id) {
    return rows.filter((row) => row.vat_id);
  }
  return rows.filter((row) => row.phone);
}

function fakePrisma(rows: Row[] = []) {
  const customer = {
    findMany: vi.fn(({ where }: { where: Where }) =>
      Promise.resolve(rowsFor(rows, where)),
    ),
    create: vi.fn().mockResolvedValue({ id: 'c-new' }),
  };
  const site = {
    findFirst: vi
      .fn()
      .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
  };
  const prisma = { customer, site } as unknown as PrismaService;
  return { prisma, customer };
}

const conflictOf = async (run: Promise<unknown>) => {
  const error: unknown = await run.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
};

describe('quick registration of a company (AUT-3925)', () => {
  it('creates a company with its name, normalized UID and no contact person', async () => {
    const { prisma, customer } = fakePrisma();

    await computeCustomerId(prisma, 't-1', dto({ vatId: 'atu 1234 5678' }));

    expect(customer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 't-1',
        type: 'COMPANY',
        company_name: 'Mueller Bau GmbH',
        vat_id: 'ATU12345678',
        first_name: '',
        last_name: '',
      }),
    });
  });

  it('refuses a UID that does not fit the country', async () => {
    const { prisma, customer } = fakePrisma();

    const error: unknown = await computeCustomerId(
      prisma,
      't-1',
      dto({ vatId: 'ATU1' }),
    ).catch((e: unknown) => e);

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'CUSTOMER_VAT_ID_INVALID',
    });
    expect(customer.create).not.toHaveBeenCalled();
  });

  it('names the existing customer with the same UID, within the tenant', async () => {
    const { prisma, customer } = fakePrisma([company]);

    await expect(
      conflictOf(
        computeCustomerId(
          prisma,
          't-1',
          dto({ companyName: 'Anders AG', vatId: 'ATU12345678' }),
        ),
      ),
    ).resolves.toMatchObject({
      candidateCustomerId: 'c-firm',
      candidateName: 'Müller Bau GmbH',
    });
    expect(customer.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't-1',
    });
    expect(customer.create).not.toHaveBeenCalled();
  });

  it('names the existing company with the same name, umlaut-insensitive, within the tenant', async () => {
    const { prisma, customer } = fakePrisma([company]);

    await expect(
      conflictOf(computeCustomerId(prisma, 't-1', dto())),
    ).resolves.toMatchObject({ candidateCustomerId: 'c-firm' });
    expect(customer.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't-1',
      type: 'COMPANY',
    });
  });

  const driver = {
    ...company,
    id: 'c-driver',
    type: 'PRIVATE',
    company_name: null,
    vat_id: null,
    first_name: 'Karin',
    last_name: 'Leitner',
    email: 'karin@example.at',
  };
  const firm = { ...company, email: null };
  const firmWithEmail = { ...company, email: 'karin@example.at' };

  it.each([
    [
      'the driver holds the email, a company has the UID',
      [driver, firm],
      { companyName: 'Anders AG', vatId: 'ATU12345678' },
      false,
    ],
    [
      'the driver holds the email, a company has the name',
      [driver, firm],
      {},
      false,
    ],
    [
      'the same email and name but another UID',
      [firmWithEmail],
      { companyName: 'Müller Bau GmbH', vatId: 'ATU87654321' },
      true,
    ],
    [
      'the same email and name but a UID in no valid format',
      [firmWithEmail],
      { companyName: 'Müller Bau GmbH', vatId: 'ATU1' },
      true,
    ],
  ])(
    'names the company when %s',
    async (_case, rows, extra, candidateEmailMatch) => {
      const { prisma, customer } = fakePrisma(rows);

      const body = await conflictOf(
        computeCustomerId(
          prisma,
          't-1',
          dto({ email: 'karin@example.at', ...extra }),
        ),
      );

      expect(body).toMatchObject({ candidateCustomerId: 'c-firm' });
      expect(Object.hasOwn(body as object, 'candidateEmailMatch')).toBe(
        candidateEmailMatch,
      );
      expect(customer.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['no UID typed', {}],
    ['the stored UID typed', { vatId: 'atu12345678' }],
  ])(
    'reuses the company that holds the email and name with %s',
    async (_case, extra) => {
      const older = { ...firm, id: 'c-older' };
      const { prisma, customer } = fakePrisma([older, firmWithEmail]);

      await expect(
        computeCustomerId(
          prisma,
          't-1',
          dto({
            companyName: 'Müller Bau GmbH',
            email: 'karin@example.at',
            ...extra,
          }),
        ),
      ).resolves.toBe('c-firm');
      expect(customer.create).not.toHaveBeenCalled();
    },
  );

  it('offers the email holder when no company has the UID or name', async () => {
    const { prisma, customer } = fakePrisma([driver]);

    await expect(
      conflictOf(
        computeCustomerId(
          prisma,
          't-1',
          dto({
            email: 'karin@example.at',
            firstName: 'Karin',
            lastName: 'Leitner',
          }),
        ),
      ),
    ).resolves.toMatchObject({
      candidateCustomerId: 'c-driver',
      candidateEmailMatch: true,
    });
    expect(customer.create).not.toHaveBeenCalled();
  });

  it('creates the company when the advisor chose to create it anyway', async () => {
    const { prisma, customer } = fakePrisma([company]);

    await expect(
      computeCustomerId(prisma, 't-1', dto({ createNewCustomer: true })),
    ).resolves.toBe('c-new');
    expect(customer.findMany).not.toHaveBeenCalled();
  });
});
