import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertCustomerPriceGroupWrite } from './customer-price-group.helpers.js';

function db(group: { is_active: boolean } | null) {
  const findFirst = vi.fn().mockResolvedValue(group);
  return {
    findFirst,
    client: {
      laborPriceGroup: { findFirst },
    } as unknown as Pick<Prisma.TransactionClient, 'laborPriceGroup'>,
  };
}

describe('assertCustomerPriceGroupWrite', () => {
  it.each([undefined, null])('skips lookup for %s', async (value) => {
    const { client, findFirst } = db(null);
    await assertCustomerPriceGroupWrite(client, 't', value, 'g-1');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('keeps an unchanged group even when it is deactivated', async () => {
    const { client, findFirst } = db({ is_active: false });
    await assertCustomerPriceGroupWrite(client, 't', 'g-1', 'g-1');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('accepts a new active group of the tenant', async () => {
    const { client, findFirst } = db({ is_active: true });
    await assertCustomerPriceGroupWrite(client, 't', 'g-2', 'g-1');
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'g-2', tenant_id: 't' },
      select: { is_active: true },
    });
  });

  it('rejects a group of another tenant', async () => {
    const { client } = db(null);
    await expect(
      assertCustomerPriceGroupWrite(client, 't', 'g-x'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects newly assigning an inactive group', async () => {
    const { client } = db({ is_active: false });
    await expect(
      assertCustomerPriceGroupWrite(client, 't', 'g-2', 'g-1'),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_PRICE_GROUP_INACTIVE' },
    });
  });
});
