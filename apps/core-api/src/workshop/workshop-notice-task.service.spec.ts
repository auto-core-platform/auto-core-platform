import { describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { noticeTaskTitle } from '../vehicle/vehicle-notice-task-title.js';
import {
  WORKSHOP_NOTICE_TASK_ERROR_CODES,
  WorkshopNoticeTaskService,
} from './workshop-notice-task.service.js';

const notice = (overrides: Record<string, unknown> = {}) => ({
  id: 'notice-1',
  tenant_id: 'tenant-1',
  vehicle_id: 'vehicle-1',
  type: 'CAMPAIGN',
  title: 'Airbag inflator',
  body: null,
  status: 'OPEN',
  external_ref: 'CAMP-1',
  due_date: null,
  resolved_at: null,
  resolved_workshop_order_id: null,
  ...overrides,
});

function buildService(role = 'OWNER') {
  const tx = {
    vehicleNotice: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({ vehicle_id: 'vehicle-1' }),
    },
    vehicleNotice: {
      findFirst: vi.fn().mockResolvedValue(notice()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ userId: 'u-1', role }),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue('site-1') };
  const tasks = { createTask: vi.fn().mockResolvedValue({ id: 'task-1' }) };
  const service = new WorkshopNoticeTaskService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    tasks as never,
  );
  return { service, prisma, tx, tasks };
}

describe('WorkshopNoticeTaskService', () => {
  it('creates the campaign task and plans the notice on the order', async () => {
    const { service, tx, tasks } = buildService();

    const task = await service.addTask('order-1', 'notice-1');

    expect(task).toEqual({ id: 'task-1' });
    expect(tasks.createTask).toHaveBeenCalledWith(
      'order-1',
      { title: 'CAMP-1: Airbag inflator' },
      { fromRecall: true },
    );
    expect(tx.vehicleNotice.updateMany.mock.calls[0][0].data).toEqual({
      resolved_workshop_order_id: 'order-1',
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('throws NotFound for an order outside the site', async () => {
    const { service, prisma, tasks } = buildService();
    prisma.workshopOrder.findFirst.mockResolvedValue(null);

    await expect(service.addTask('order-1', 'notice-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tasks.createTask).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a remark',
      { type: 'REMARK' },
      UnprocessableEntityException,
      WORKSHOP_NOTICE_TASK_ERROR_CODES.NOT_ACTION_NOTICE,
    ],
    [
      'a resolved notice',
      { status: 'DONE' },
      ConflictException,
      WORKSHOP_NOTICE_TASK_ERROR_CODES.NOTICE_NOT_OPEN,
    ],
    [
      'a notice of another vehicle',
      { vehicle_id: 'other' },
      UnprocessableEntityException,
      WORKSHOP_NOTICE_TASK_ERROR_CODES.VEHICLE_MISMATCH,
    ],
    [
      'an already planned notice',
      { resolved_workshop_order_id: 'order-2' },
      ConflictException,
      WORKSHOP_NOTICE_TASK_ERROR_CODES.ALREADY_PLANNED,
    ],
  ])('rejects %s', async (_name, override, errorClass, code) => {
    const { service, prisma, tasks } = buildService();
    prisma.vehicleNotice.findFirst.mockResolvedValue(notice(override));

    await expect(service.addTask('order-1', 'notice-1')).rejects.toMatchObject({
      constructor: errorClass,
      response: { code },
    });
    expect(tasks.createTask).not.toHaveBeenCalled();
  });

  it('rejects a lost race on the notice with 409', async () => {
    const { service, tx } = buildService();
    tx.vehicleNotice.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.addTask('order-1', 'notice-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('releases the notice again when the task cannot be created', async () => {
    const { service, tx, tasks } = buildService();
    tasks.createTask.mockRejectedValue(new Error('order is completed'));

    await expect(service.addTask('order-1', 'notice-1')).rejects.toThrow(
      'order is completed',
    );
    expect(tx.vehicleNotice.updateMany.mock.calls[1][0].data).toEqual({
      resolved_workshop_order_id: null,
    });
    // planning and the release are both audited
    expect(tx.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('rejects the TECH role with 403', async () => {
    const { service, tasks } = buildService('TECH');

    await expect(service.addTask('order-1', 'notice-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tasks.createTask).not.toHaveBeenCalled();
  });
});

describe('noticeTaskTitle', () => {
  it('puts the code first and adds no language-specific prefix', () => {
    expect(
      noticeTaskTitle({ type: 'RECALL', external_ref: 'R-9', title: 'Brakes' }),
    ).toBe('R-9: Brakes');
    expect(
      noticeTaskTitle({ type: 'CAMPAIGN', external_ref: null, title: 'Check' }),
    ).toBe('Check');
  });
});
