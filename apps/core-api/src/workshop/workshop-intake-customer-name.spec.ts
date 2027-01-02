import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';
import { customerNameWithContact } from '../common/format/customer-name.js';
import {
  assertIntakeVinFreeOrConfirmed,
  computeCustomerId,
} from './workshop-intake-vehicle.helpers.js';

const company = {
  id: 'c-1',
  type: 'COMPANY',
  company_name: 'Leitner Bau GmbH',
  first_name: 'Karin',
  last_name: 'Leitner',
  phone: null,
};

async function conflictBody(run: Promise<unknown>) {
  const error = await run.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

describe('intake conflicts name a company first (AUT-3687)', () => {
  it.each([
    [
      'a company with a contact person',
      company,
      'Leitner Bau GmbH (Karin Leitner)',
    ],
    [
      'a company without a contact person',
      { ...company, first_name: '', last_name: '' },
      'Leitner Bau GmbH',
    ],
    [
      'a company whose person only repeats the name',
      { ...company, first_name: '', last_name: 'Leitner Bau GmbH' },
      'Leitner Bau GmbH',
    ],
    [
      'a private customer with a leftover company name',
      { ...company, type: 'PRIVATE' },
      'Karin Leitner',
    ],
  ])('names %s', (_case, customer, expected) => {
    expect(customerNameWithContact(customer)).toBe(expected);
  });

  it('uses that name in the customer match conflict', async () => {
    const prisma = {
      customer: { findMany: vi.fn().mockResolvedValue([company]) },
    } as unknown as PrismaService;

    const body = await conflictBody(
      computeCustomerId(prisma, 't-1', {
        email: 'office@leitner.example',
        firstName: 'Susanne',
        lastName: 'Andere',
      } as RegisterIntakeDto),
    );

    expect(body).toMatchObject({
      candidateName: 'Leitner Bau GmbH (Karin Leitner)',
    });
  });

  it('uses that name for the owner of an existing vehicle', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'v-1',
      plate: 'W-1AB',
      make: 'VW',
      model: 'Golf',
      customer_id: company.id,
      customer: company,
    });
    const prisma = {
      vehicle: { findFirst, findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;

    const body = await conflictBody(
      assertIntakeVinFreeOrConfirmed(prisma, 't-1', {
        vin: 'WVWZZZAUZLP000001',
      } as RegisterIntakeDto),
    );

    expect(body).toMatchObject({
      ownerName: 'Leitner Bau GmbH (Karin Leitner)',
    });
  });
});
