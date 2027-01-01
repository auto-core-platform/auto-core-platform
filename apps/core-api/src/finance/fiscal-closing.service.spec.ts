import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { mayPostInClosing } from './closing-permission.js';
import { asMember } from './closing-permission.spec.support.js';
import { FinanceService } from './finance.service.js';
import { FiscalClosingController } from './fiscal-closing.controller.js';
import { FiscalClosingService } from './fiscal-closing.service.js';
import { FiscalPeriodUnlockService } from './fiscal-period-unlock.service.js';
import { createFinanceFakeTx } from './legal-entity-finance-settings.spec.support.js';

const NOW = new Date('2027-01-10T09:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function build(dates: { lock?: string; closing?: string } = {}) {
  const fake = createFinanceFakeTx({
    entities: [{ id: 'le-1', name: 'Erste GmbH' }, { id: 'le-2' }],
    entityRows: ['le-1', 'le-2'].map((id, index) => ({
      legal_entity_id: id,
      invoice_prefix: `RE${index}-`,
      lock_date: dates.lock ? day(dates.lock) : null,
      closing_date: dates.closing ? day(dates.closing) : null,
    })),
  });
  // The unlock writes the mirrored tenant row without a second history entry.
  Object.assign(fake.mocks.financeSettings, {
    updateManyAndReturn: fake.mocks.financeSettings.updateMany,
  });
  const context = {
    getTenantId: () => Promise.resolve('tenant-1'),
    getAuthenticatedUser: () => ({ role: 'OWNER' }),
  } as never;
  const site = { tryGetSite: () => Promise.resolve(null) } as never;
  const audit = { recordTenantMutation: jest.fn() };
  const finance = new FinanceService(fake.prisma, context, site);
  const services = [fake.prisma, context, site, audit as never] as const;
  const row = (id = 'le-1') =>
    fake.entityRows.find((entry) => entry.legal_entity_id === id)!;
  return {
    ...fake,
    audit,
    row,
    finance,
    closing: new FiscalClosingService(...services, finance),
    unlocking: new FiscalPeriodUnlockService(...services, finance),
  };
}

describe('closing date of a company (AUT-4900)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('starts the closing of one company and logs old and new date', async () => {
    const { closing, row, audit, mocks } = build({ lock: '2026-11-30' });

    await expect(
      closing.setClosingDate({ closing_date: '2026-12-31' }, 'le-1'),
    ).resolves.toEqual({
      legal_entity_id: 'le-1',
      closing_date: '2026-12-31',
    });

    expect(row().closing_date).toEqual(day('2026-12-31'));
    expect(row().lock_date).toEqual(day('2026-11-30'));
    expect(row('le-2').closing_date).toBeNull();
    // The row lock every booking takes comes before the write.
    expect(mocks.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.legalEntityFinanceSettings.update.mock.invocationCallOrder[0],
    );
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'FinanceSettings',
        before: { closing_date: null },
        after: {
          closing_date: '2026-12-31T00:00:00.000Z',
          legal_entity_name: 'Erste GmbH',
        },
        changedFields: ['closing_date', 'legal_entity_name'],
      }),
      expect.anything(),
    );
  });

  it.each(['2026-12-15', null])(
    'moves it back to %s with a reason in the history',
    async (next) => {
      const { closing, row, audit } = build({ closing: '2026-12-31' });

      await expect(
        closing.setClosingDate({ closing_date: next }, 'le-1'),
      ).rejects.toMatchObject({
        status: 422,
        response: { code: 'FISCAL_CLOSING_REASON_REQUIRED' },
      });
      expect(row().closing_date).toEqual(day('2026-12-31'));

      await closing.setClosingDate(
        { closing_date: next, reason: 'Beleg fehlt' },
        'le-1',
      );
      expect(row().closing_date).toEqual(next && day(next));
      expect(audit.recordTenantMutation.mock.calls[0][0]).toMatchObject({
        before: { closing_date: '2026-12-31T00:00:00.000Z' },
        after: {
          closing_date: next && `${next}T00:00:00.000Z`,
          closing_reason: 'Beleg fehlt',
        },
      });
    },
  );

  it.each([
    ['today', '2027-01-10', 'FISCAL_CLOSING_DATE_MUST_BE_PAST'],
    ['the lock date', '2026-11-30', 'FISCAL_CLOSING_DATE_NOT_AFTER_LOCK'],
  ])('refuses %s', async (_name, next, code) => {
    const { closing, row, audit } = build({ lock: '2026-11-30' });

    await expect(
      closing.setClosingDate({ closing_date: next, reason: 'x' }, 'le-1'),
    ).rejects.toMatchObject({ status: 422, response: { code } });
    expect(row().closing_date).toBeNull();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('writes nothing for the stored date', async () => {
    const { closing, audit, row } = build({ closing: '2026-12-31' });
    await closing.setClosingDate({ closing_date: '2026-12-31' }, 'le-1');
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
    expect(row()).not.toHaveProperty('period_changed_at');
  });

  it.each<[string, (services: ReturnType<typeof build>) => Promise<unknown>]>([
    [
      'starts the closing',
      ({ closing }) =>
        closing.setClosingDate({ closing_date: '2027-01-05' }, 'le-1'),
    ],
    [
      'locks for good',
      ({ finance }) => finance.advanceLockDate('2027-01-05', 'le-1'),
    ],
    [
      'unlocks',
      ({ unlocking }) =>
        unlocking.unlock({ new_lock_date: '2026-11-30', reason: 'x' }, 'le-1'),
    ],
  ])(
    'keeps who %s and when for the state of the month (AUT-4901)',
    async (_name, change) => {
      const services = build({ lock: '2026-12-31' });

      await asMember('ACCOUNTING', () => change(services));

      expect(services.row()).toMatchObject({
        period_changed_at: NOW,
        period_changed_by_user_id: 'uid-1',
      });
      expect(services.row('le-2')).not.toHaveProperty('period_changed_at');
    },
  );

  it.each([
    ['none', undefined, '2026-12-31'],
    ['a later one', '2027-01-05', '2027-01-05'],
  ])(
    'an unlock opens the month for accounting only, with %s before',
    async (_name, closing, expected) => {
      const { unlocking, row, audit } = build({ lock: '2026-12-31', closing });

      await unlocking.unlock(
        { new_lock_date: '2026-11-30', reason: 'Nachtrag' },
        'le-1',
      );

      expect(row().lock_date).toEqual(day('2026-11-30'));
      expect(row().closing_date).toEqual(day(expected));
      expect(audit.recordTenantMutation.mock.calls[0][0]).toMatchObject({
        before: { lock_date: '2026-12-31T00:00:00.000Z' },
        after: {
          lock_date: '2026-11-30T00:00:00.000Z',
          closing_date: `${expected}T00:00:00.000Z`,
          unlock_reason: 'Nachtrag',
        },
      });
    },
  );
});

describe('FiscalClosingController role matrix (AUT-4900)', () => {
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
      method: 'PATCH',
      path: '/api/finance/settings/closing-date',
    };
    return new PermissionGuard(resolver).canActivate({
      getClass: () => FiscalClosingController,
      getHandler: () => FiscalClosingController.prototype.setClosingDate,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext);
  };

  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'])(
    '%s may set the date, and the admitted request may book in the month',
    async (role) => {
      await TenantContextStorage.run(async () => {
        await expect(pass(role)).resolves.toBe(true);
        expect(mayPostInClosing()).toBe(true);
      });
    },
  );

  it.each(['SALES', 'TECH', 'DEMO'])('%s gets 403', async (role) => {
    await TenantContextStorage.run(async () => {
      await expect(pass(role)).rejects.toThrow(ForbiddenException);
      expect(mayPostInClosing()).toBe(false);
    });
  });
});
