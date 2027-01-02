import { describe, expect, it, vi } from 'vitest';
import { EmployeeRole } from '@prisma/client';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import {
  checkUiAuditMechanicQueue,
  ensureUiAuditMechanicEmployee,
} from './ui-audit-mechanic.js';

const TENANT_ID = 'tenant-1';
const USER_ID = 'user-mechanic';

type EmployeeRow = { id: string; role: EmployeeRole; is_active: boolean };

function buildContext(options: {
  existing?: EmployeeRow | null;
  queue?: unknown[];
}) {
  const employee = {
    findFirst: vi.fn().mockResolvedValue(options.existing ?? null),
    create: vi.fn().mockResolvedValue({ id: 'employee-new' }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const system = {
    user: {
      findUnique: vi.fn().mockResolvedValue({
        id: USER_ID,
        firebaseUid: 'firebase-mechanic',
        memberships: [{ role: 'TECH' }],
      }),
    },
  };
  const execution = {
    getMechanicQueue: vi.fn().mockResolvedValue(options.queue ?? []),
  };
  const log = vi.fn();
  const app = {
    get: vi.fn((token: { name?: string }) =>
      token.name === 'MechanicExecutionService' ? execution : system,
    ),
  };
  const ctx = {
    app,
    prisma: { employee },
    tenantId: TENANT_ID,
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: { firebaseUid: 'admin', email: 'admin@x', role: 'ADMIN' },
    log,
  } as unknown as UiAuditSeedContext;
  return { ctx, employee, execution, log };
}

describe('ensureUiAuditMechanicEmployee', () => {
  it('creates an active MECHANIC employee linked to the tablet mechanic user', async () => {
    const { ctx, employee } = buildContext({ existing: null });

    await expect(ensureUiAuditMechanicEmployee(ctx)).resolves.toBe(
      'employee-new',
    );

    expect(employee.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: TENANT_ID, user_id: USER_ID },
      }),
    );
    expect(employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: TENANT_ID,
          user_id: USER_ID,
          role: EmployeeRole.MECHANIC,
          is_active: true,
        }),
      }),
    );
    expect(employee.updateMany).not.toHaveBeenCalled();
  });

  it('changes nothing when the linked employee is already an active mechanic', async () => {
    const { ctx, employee } = buildContext({
      existing: {
        id: 'employee-1',
        role: EmployeeRole.MECHANIC,
        is_active: true,
      },
    });

    await expect(ensureUiAuditMechanicEmployee(ctx)).resolves.toBe(
      'employee-1',
    );

    expect(employee.create).not.toHaveBeenCalled();
    expect(employee.updateMany).not.toHaveBeenCalled();
  });

  it('reactivates the linked employee and restores the MECHANIC role', async () => {
    const { ctx, employee } = buildContext({
      existing: {
        id: 'employee-1',
        role: EmployeeRole.SERVICE_ADVISOR,
        is_active: false,
      },
    });

    await expect(ensureUiAuditMechanicEmployee(ctx)).resolves.toBe(
      'employee-1',
    );

    expect(employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'employee-1', tenant_id: TENANT_ID },
      data: { role: EmployeeRole.MECHANIC, is_active: true },
    });
    expect(employee.create).not.toHaveBeenCalled();
  });
});

describe('checkUiAuditMechanicQueue', () => {
  it('logs how many tasks the mechanic queue shows', async () => {
    const { ctx, execution, log } = buildContext({ queue: [{}, {}, {}] });

    await expect(checkUiAuditMechanicQueue(ctx, 'employee-1')).resolves.toBe(3);

    expect(execution.getMechanicQueue).toHaveBeenCalledWith('employee-1');
    expect(log).toHaveBeenCalledWith(
      'mechanic: queue of tablet-mechanic@auto.core.at has 3 tasks',
    );
  });

  it('warns when the mechanic queue is empty', async () => {
    const { ctx, log } = buildContext({ queue: [] });

    await expect(checkUiAuditMechanicQueue(ctx, 'employee-1')).resolves.toBe(0);

    expect(log).toHaveBeenCalledWith(
      expect.stringContaining(
        'WARNING: queue of tablet-mechanic@auto.core.at is empty',
      ),
    );
  });
});
