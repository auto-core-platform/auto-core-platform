import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { BookingLockController } from './booking-lock.controller.js';
import { strictestBookingLock } from './booking-lock.js';
import { BookingLockService } from './booking-lock.service.js';
import { asMember } from './closing-permission.spec.support.js';
import { createFinanceFakeTx } from './legal-entity-finance-settings.spec.support.js';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** December is in closing at company 1; company 2 has only locked October. */
function build(
  activeSite: string | null = null,
  authorizedSites = ['site-1', 'site-2'],
) {
  const fake = createFinanceFakeTx({
    entities: [{ id: 'le-1' }, { id: 'le-2' }],
    sites: { 'site-1': 'le-1', 'site-2': 'le-2' },
    entityRows: [
      {
        legal_entity_id: 'le-1',
        invoice_prefix: 'A-',
        lock_date: day('2026-11-30'),
        closing_date: day('2026-12-31'),
      },
      {
        legal_entity_id: 'le-2',
        invoice_prefix: 'B-',
        lock_date: day('2026-10-31'),
        closing_date: day('2026-10-31'),
      },
    ],
  });
  type Where = { id: string; tenant_id: string; site_id?: { in: string[] } };
  const ownRow = (row: object) =>
    jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        where.id === 'doc-2' &&
          where.tenant_id === 'tenant-1' &&
          (where.site_id?.in.includes('site-2') ?? true)
          ? row
          : null,
      ),
    );
  Object.assign(fake.prisma, {
    invoice: { findFirst: ownRow({ legal_entity_id: 'le-2' }) },
    vehiclePurchase: {
      findFirst: ownRow({ site: { legal_entity_id: 'le-2' } }),
    },
  });
  return new BookingLockService(
    fake.prisma,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    {
      tryGetSite: () => Promise.resolve(activeSite && { id: activeSite }),
      listAuthorizedSiteIds: () => Promise.resolve(authorizedSites),
    } as never,
  );
}

const COMPANY_2 = {
  lockDay: '2026-10-31',
  lockedUntil: '2026-10-31',
  closingUntil: null,
};

describe('booking lock for date fields (AUT-4901)', () => {
  it.each([
    ['ACCOUNTING', '2026-11-30'],
    ['OWNER', '2026-11-30'],
    ['SALES', '2026-12-31'],
    ['TECH', '2026-12-31'],
  ])(
    'the last closed day of the month end is for %s %s',
    async (role, lockDay) => {
      await expect(
        asMember(role, () => build('site-1').forBooking({})),
      ).resolves.toEqual({
        lockDay,
        lockedUntil: '2026-11-30',
        closingUntil: '2026-12-31',
      });
    },
  );

  it.each([
    ['the company of the active site', 'site-2', {}],
    ['the company of the invoice', 'site-1', { invoiceId: 'doc-2' }],
    [
      'the company that bought the vehicle',
      'site-1',
      { vehiclePurchaseId: 'doc-2' },
    ],
  ])('goes by %s', async (_name, site, query) => {
    await expect(
      asMember('SALES', () => build(site).forBooking(query)),
    ).resolves.toEqual(COMPANY_2);
  });

  it.each([{ invoiceId: 'other' }, { vehiclePurchaseId: 'other' }])(
    'answers 404 for a record of another tenant: %o',
    async (query) => {
      await expect(
        asMember('ACCOUNTING', () => build('site-1').forBooking(query)),
      ).rejects.toMatchObject({ status: 404 });
    },
  );

  it('answers 404 for a vehicle purchase of a site the caller may not see', async () => {
    await expect(
      asMember('ACCOUNTING', () =>
        build('site-1', ['site-1']).forBooking({ vehiclePurchaseId: 'doc-2' }),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('takes the latest day of every company of one bill', () => {
    const closing = {
      lockDay: '2026-12-31',
      lockedUntil: '2026-11-30',
      closingUntil: '2026-12-31',
    };
    expect(strictestBookingLock([COMPANY_2, closing])).toEqual(closing);

    const locked = {
      lockDay: '2026-12-31',
      lockedUntil: '2026-12-31',
      closingUntil: null,
    };
    // One company has locked the month the other one still closes: it is locked for the bill.
    expect(strictestBookingLock([closing, locked])).toEqual(locked);
  });
});

describe('BookingLockController role matrix (AUT-4901)', () => {
  const pass = (role: string) => {
    const resolver = new PermissionResolver({
      tenantMember: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ role, demo_access_expires_at: null }),
      },
    } as never);
    const request = {
      user: { userId: 'uid-1', tenantId: 'tenant-1', role },
      method: 'GET',
      path: '/api/finance/booking-lock',
    };
    return TenantContextStorage.run(() =>
      new PermissionGuard(resolver).canActivate({
        getClass: () => BookingLockController,
        getHandler: () => BookingLockController.prototype.getBookingLock,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext),
    );
  };

  it.each(['OWNER', 'ADMIN', 'ACCOUNTING', 'SALES', 'DEMO'])(
    '%s may read which days are closed',
    async (role) => {
      await expect(pass(role)).resolves.toBe(true);
    },
  );

  it('TECH gets 403', async () => {
    await expect(pass('TECH')).rejects.toThrow(ForbiddenException);
  });
});
