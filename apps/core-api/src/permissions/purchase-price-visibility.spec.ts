import { jest } from '@jest/globals';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { firstValueFrom, of } from 'rxjs';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  legacyAccess,
  memberAccess,
  PermissionResolver,
} from './permission-resolver.js';
import {
  omitPurchasePrices,
  PurchasePriceInterceptor,
} from './purchase-price-visibility.js';

const member = (
  role: 'OWNER' | 'ADMIN' | 'SALES' | 'TECH' | 'DEMO' | 'ACCOUNTING',
  isPartsClerk = false,
) =>
  memberAccess({
    role,
    can_collect_payment: false,
    can_approve_dunning: false,
    is_parts_clerk: isPartsClerk,
  }).permissions;

describe('stock.cost.read (AUT-3137)', () => {
  it('belongs to owner, admin and accounting by role', () => {
    for (const role of ['OWNER', 'ADMIN', 'ACCOUNTING'] as const) {
      expect([role, member(role).has('stock.cost.read')]).toEqual([role, true]);
    }
    for (const role of ['SALES', 'TECH', 'DEMO'] as const) {
      expect([role, member(role).has('stock.cost.read')]).toEqual([
        role,
        false,
      ]);
    }
  });

  it('is added for a sales member with the Teiledienst function, never for a mechanic login', () => {
    expect(member('SALES', true).has('stock.cost.read')).toBe(true);
    expect(member('TECH', true).has('stock.cost.read')).toBe(false);
  });

  it('gives accounting no write on stock', () => {
    const accounting = legacyAccess('ACCOUNTING').permissions;
    for (const write of [
      'stock.adjust',
      'stock.receive',
      'stock.move',
      'stock.item.update',
      'stock.count',
    ] as const) {
      expect([write, accounting.has(write)]).toEqual([write, false]);
    }
  });

  it('reads the Teiledienst function of the same tenant only', async () => {
    const findFirst = jest.fn(async (_args: unknown) => ({
      role: 'SALES',
      can_collect_payment: false,
      demo_access_expires_at: null,
      user: { employees: [{ id: 'employee-1' }] },
    }));
    const resolver = new PermissionResolver({
      tenantMember: { findFirst },
    } as unknown as PrismaService);

    const access = await resolver.resolveMemberAccess('tenant-1', 'uid-1');

    expect(access?.permissions.has('stock.cost.read')).toBe(true);
    expect(findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { tenant_id: 'tenant-1' },
      select: {
        user: {
          select: {
            employees: {
              where: {
                tenant_id: 'tenant-1',
                is_active: true,
                role: 'PARTS_CLERK',
              },
            },
          },
        },
      },
    });
  });

  it('removes purchase price keys at any depth and keeps values', () => {
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const price = new Prisma.Decimal('74.90');

    const projected = omitPurchasePrices({
      data: [
        {
          price,
          createdAt,
          cost_price: 33.5,
          vendor_costs: [{ vendor_id: 'v', last_cost: 30 }],
          cost_basis: '33.50',
          extended_value: '67.00',
          unitCost: '33.50',
          unitCostSource: 'AVG',
          costPriceEst: 1,
        },
      ],
    });

    expect(projected).toEqual({ data: [{ price, createdAt }] });
  });

  it.each(['last_cost', 'last_cost_at', 'suggestedUnitCost'])(
    'removes %s from a supplier article or order hint (S10)',
    (key) => {
      expect(omitPurchasePrices([{ id: 'a', [key]: '12.50' }])).toEqual([
        { id: 'a' },
      ]);
    },
  );

  it.each([
    ['SALES', { price: 74.9 }],
    ['ADMIN', { price: 74.9, cost_price: 33.5 }],
  ])('projects the response for %s', async (role, expected) => {
    const interceptor = new PurchasePriceInterceptor({
      getAuthenticatedUser: () => ({ role }),
    } as unknown as TenantContextService);
    const next: CallHandler = {
      handle: () => of({ price: 74.9, cost_price: 33.5 }),
    };

    const body = await firstValueFrom(
      interceptor.intercept({} as ExecutionContext, next),
    );

    expect(body).toEqual(expected);
  });
});
