import { describe, expect, it, vi } from 'vitest';
import { recordLoanerContact } from './loaner-contact.helpers.js';

function client(user: object | null, count = 1) {
  const findFirst = vi.fn(async () => user);
  const updateMany = vi.fn(async () => ({ count }));
  return {
    findFirst,
    updateMany,
    prisma: { user: { findFirst }, loanerBooking: { updateMany } } as never,
  };
}

const input = {
  tenantId: 't1',
  siteId: 's1',
  bookingId: 'b1',
  firebaseUid: 'uid-1',
  note: '  comes at 4 pm ',
};

describe('recordLoanerContact (AUT-3999)', () => {
  it('stamps time and person on an open loan of tenant and site', async () => {
    const mock = client({
      id: 'u1',
      firstName: 'Anna',
      lastName: 'Berger',
      email: 'anna@example.test',
    });

    await expect(recordLoanerContact(mock.prisma, input)).resolves.toBe(true);
    expect(mock.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 't1',
        id: 'b1',
        status: { in: ['RESERVED', 'HANDED_OVER'] },
        loaner_vehicle: { site_id: 's1' },
      },
      data: {
        contacted_at: expect.any(Date),
        contacted_by_user_id: 'u1',
        contacted_by_name: 'Anna Berger',
        contact_note: 'comes at 4 pm',
      },
    });
  });

  it('reports false when no open loan matched and keeps an empty note empty', async () => {
    const mock = client(null, 0);

    await expect(
      recordLoanerContact(mock.prisma, {
        ...input,
        firebaseUid: undefined,
        note: '  ',
      }),
    ).resolves.toBe(false);
    expect(mock.findFirst).not.toHaveBeenCalled();
    expect(mock.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          contacted_by_user_id: null,
          contacted_by_name: null,
          contact_note: null,
        }),
      }),
    );
  });
});
