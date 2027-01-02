import { describe, expect, it, vi } from 'vitest';
import { findIntakeCustomerMatch } from '../workshop/workshop-intake-customer-match.helpers.js';
import { lookupCustomerDuplicates } from './customer-duplicate-lookup.js';
import { enrichCustomerCreateProposal } from './customer-propose.js';
import {
  createDuplicateCheckPrisma,
  duplicateCheckCustomerRow,
  DUPLICATE_CHECK_TENANT_ID,
} from './customer-duplicate-check.spec.support.js';

describe('lookupCustomerDuplicates (AUT-2822)', () => {
  const stored = duplicateCheckCustomerRow({
    first_name: 'Max',
    last_name: 'Mustermann',
    phone: '0664/123 45 67',
    phone_digits: '06641234567',
  });

  it.each(['0664 1234567', '+43 664 1234567', '0043 (664) 123-4567'])(
    'finds a number stored with a slash when typed as %s',
    async (phone) => {
      const prisma = createDuplicateCheckPrisma([stored]);

      const result = await lookupCustomerDuplicates(
        prisma,
        DUPLICATE_CHECK_TENANT_ID,
        { phone },
      );

      expect(result.data).toEqual([
        expect.objectContaining({
          display_name: 'Max Mustermann',
          match_reasons: ['phone'],
        }),
      ]);
    },
  );

  it.each([
    ['+49 170 1234567', '0049 170 1234567'],
    ['0049 170 1234567', '+49 170 1234567'],
    ['+49 170 1234567', '+49 170 1234567'],
    ['0049 170 1234567', '0049 170 1234567'],
  ])('finds the foreign number %s when typed as %s', async (saved, phone) => {
    const prisma = createDuplicateCheckPrisma([
      duplicateCheckCustomerRow({
        phone: saved,
        phone_digits: '491701234567',
      }),
    ]);

    const result = await lookupCustomerDuplicates(
      prisma,
      DUPLICATE_CHECK_TENANT_ID,
      { phone },
    );

    expect(result.data).toEqual([
      expect.objectContaining({ match_reasons: ['phone'] }),
    ]);
  });

  it('finds a customer by a further number and shows that number (AUT-4905)', async () => {
    const prisma = createDuplicateCheckPrisma([
      duplicateCheckCustomerRow({
        phone: '0664 1234567',
        phone_digits: '06641234567',
        further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
        further_phone_digits: ' 0316555123 ',
      }),
    ]);

    const result = await lookupCustomerDuplicates(
      prisma,
      DUPLICATE_CHECK_TENANT_ID,
      { phone: '+43 316 555123' },
    );

    expect(result.data).toEqual([
      expect.objectContaining({
        phone: '0316 555123',
        match_reasons: ['phone'],
      }),
    ]);
  });

  it('searches within the tenant only', async () => {
    const prisma = createDuplicateCheckPrisma([stored]);

    await lookupCustomerDuplicates(prisma, DUPLICATE_CHECK_TENANT_ID, {
      phone: '0664 1234567',
      vat_id: 'ATU12345678',
    });

    const calls = vi.mocked(prisma.customer.findMany).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    for (const [args] of calls) {
      expect(args?.where?.tenant_id).toBe(DUPLICATE_CHECK_TENANT_ID);
    }
  });

  it('AUT-4311: names every holder of an e-mail and leaves the edited customer out', async () => {
    const holders = [
      duplicateCheckCustomerRow({ id: 'c-max', email: 'familie@example.at' }),
      duplicateCheckCustomerRow({ id: 'c-eva', email: 'Familie@Example.at' }),
    ];
    const prisma = createDuplicateCheckPrisma(holders);
    const lookup = (exclude_id?: string) =>
      lookupCustomerDuplicates(prisma, DUPLICATE_CHECK_TENANT_ID, {
        email: 'familie@example.at',
        exclude_id,
      });

    const all = await lookup();
    expect(all.data.map((hit) => hit.match_reasons)).toEqual([
      ['email'],
      ['email'],
    ]);
    expect((await lookup('c-max')).data.map((hit) => hit.id)).not.toContain(
      'c-max',
    );
  });

  it('returns nothing without phone, UID or e-mail', async () => {
    const prisma = createDuplicateCheckPrisma([stored]);

    await expect(
      lookupCustomerDuplicates(prisma, DUPLICATE_CHECK_TENANT_ID, {}),
    ).resolves.toEqual({ data: [] });
  });

  it('warns the same way in the workshop intake', async () => {
    const prisma = createDuplicateCheckPrisma([stored]);

    const match = await findIntakeCustomerMatch(
      prisma,
      DUPLICATE_CHECK_TENANT_ID,
      { phone: '+43 664 1234567' },
    );

    expect(match?.id).toBe(stored.id);
  });

  it('flags the same customer on an assistant proposal', async () => {
    const prisma = createDuplicateCheckPrisma([stored]);

    const payload = await enrichCustomerCreateProposal(
      { prisma, tenantId: DUPLICATE_CHECK_TENANT_ID },
      {
        customer_type: 'PRIVATE',
        first_name: 'Max',
        last_name: 'Mustermann',
        phone: '+43 664 1234567',
        idempotency_key: 'aut-2822-proposal',
      },
    );

    expect(payload.duplicate_check.candidate_ids).toEqual([stored.id]);
  });
});
