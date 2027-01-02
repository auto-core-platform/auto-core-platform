import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Test } from '@nestjs/testing';
import { AttendanceEventType as T } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { WorkshopLaborEntryService } from './workshop-labor-entry.service.js';

const entry = {
  id: 'labor-1',
  employee_id: 'emp-1',
  started_at: new Date('2026-08-21T06:00:00Z'),
  ended_at: new Date('2026-08-21T21:59:00Z'),
  pause_reason: 'AUTO_SHIFT_CLOSE',
  employee: { name: 'Max Mechaniker' },
};

describe('WorkshopLaborEntryService (AUT-3001)', () => {
  let service: WorkshopLaborEntryService;
  let prisma: {
    $transaction: Mock;
    workshopTask: { findFirst: Mock };
    laborEntry: {
      findMany: Mock;
      findFirst: Mock;
      updateMany: Mock;
    };
    attendanceEvent: { findFirst: Mock; findMany: Mock };
  };
  let audit: { recordTenantMutation: Mock };

  beforeEach(async () => {
    prisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
      workshopTask: {
        findFirst: vi.fn().mockResolvedValue({ id: 'task-1' }),
      },
      laborEntry: {
        findMany: vi.fn().mockResolvedValue([entry]),
        findFirst: vi.fn().mockResolvedValue(entry),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      attendanceEvent: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'a',
            type: T.CLOCK_IN,
            occurred_at: new Date('2026-08-21T05:00:00Z'),
            createdAt: new Date(),
          },
          {
            id: 'b',
            type: T.CLOCK_OUT,
            occurred_at: new Date('2026-08-21T14:00:00Z'),
            createdAt: new Date(),
          },
        ]),
      },
    };
    audit = { recordTenantMutation: vi.fn().mockResolvedValue(undefined) };
    const module = await Test.createTestingModule({
      providers: [
        WorkshopLaborEntryService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        {
          provide: TenantContextService,
          useValue: { getTenantId: vi.fn().mockResolvedValue('tenant-1') },
        },
        {
          provide: SiteContextService,
          useValue: {
            listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
          },
        },
      ],
    }).compile();
    service = module.get(WorkshopLaborEntryService);
  });

  it('lists entries of the tenant and flags time outside the attendance', async () => {
    const list = await service.list('order-1', 'task-1');

    expect(prisma.workshopTask.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'task-1',
          tenant_id: 'tenant-1',
          workshop_order_id: 'order-1',
          workshop_order: { site_id: { in: ['site-1'] } },
        },
      }),
    );
    expect(prisma.laborEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', workshop_task_id: 'task-1' },
      }),
    );
    expect(list).toEqual([
      expect.objectContaining({
        id: 'labor-1',
        employeeName: 'Max Mechaniker',
        needsReview: true,
      }),
    ]);
  });

  it('returns an empty list for a task without clocked time', async () => {
    prisma.laborEntry.findMany.mockResolvedValue([]);
    await expect(service.list('order-1', 'task-1')).resolves.toEqual([]);
  });

  it('corrects the end, logs old and new value with the reason and clears the flag', async () => {
    prisma.laborEntry.findMany.mockResolvedValue([
      { ...entry, ended_at: new Date('2026-08-21T14:00:00Z') },
    ]);

    const result = await service.correct('order-1', 'task-1', 'labor-1', {
      endedAt: '2026-08-21T14:00:00Z',
      reason: 'Ausstempeln vergessen',
    });

    expect(prisma.laborEntry.updateMany).toHaveBeenCalledWith({
      where: { id: 'labor-1', tenant_id: 'tenant-1' },
      data: {
        started_at: entry.started_at,
        ended_at: new Date('2026-08-21T14:00:00Z'),
      },
    });
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'LaborEntryCorrection',
        entityId: 'labor-1',
        before: expect.objectContaining({
          ended_at: '2026-08-21T21:59:00.000Z',
        }),
        after: expect.objectContaining({
          ended_at: '2026-08-21T14:00:00.000Z',
          correction_reason: 'Ausstempeln vergessen',
        }),
      }),
      prisma,
    );
    expect(result.needsReview).toBe(false);
  });

  it('requires a reason', async () => {
    await expect(
      service.correct('order-1', 'task-1', 'labor-1', {
        endedAt: '2026-08-21T14:00:00Z',
        reason: '  ',
      }),
    ).rejects.toMatchObject({ response: { code: 'ATTENDANCE_NOTE_REQUIRED' } });
    expect(prisma.laborEntry.updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 for an entry of another task or tenant', async () => {
    prisma.laborEntry.findFirst.mockResolvedValue(null);
    await expect(
      service.correct('order-1', 'task-1', 'other', {
        endedAt: '2026-08-21T14:00:00Z',
        reason: 'x',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(prisma.laborEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'other',
          tenant_id: 'tenant-1',
          workshop_task_id: 'task-1',
        },
      }),
    );
  });

  it('refuses to correct time that is still running', async () => {
    prisma.laborEntry.findFirst.mockResolvedValue({ ...entry, ended_at: null });
    await expect(
      service.correct('order-1', 'task-1', 'labor-1', {
        endedAt: '2026-08-21T14:00:00Z',
        reason: 'x',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('answers 404 for a task of another order', async () => {
    prisma.workshopTask.findFirst.mockResolvedValue(null);
    await expect(service.list('order-1', 'foreign')).rejects.toMatchObject({
      status: 404,
    });
  });
});
