import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { PushDefaultsService } from './push-defaults.service.js';

function setup() {
  const prisma = {
    pushRoleDefault: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({}),
    },
    employee: { findMany: vi.fn().mockResolvedValue([]) },
    pushPreference: { findMany: vi.fn().mockResolvedValue([]) },
    pushDevice: { groupBy: vi.fn().mockResolvedValue([]) },
  };
  const tenantContext = { getTenantId: vi.fn().mockResolvedValue('t-1') };
  const service = new PushDefaultsService(
    prisma as never,
    tenantContext as never,
  );
  return { service, prisma };
}

describe('PushDefaultsService (AUT-2214)', () => {
  it('lists every assignable role, empty when nothing was set', async () => {
    const { service, prisma } = setup();
    prisma.pushRoleDefault.findMany.mockResolvedValue([
      {
        role: 'SERVICE_ADVISOR',
        enabled_events: ['CUSTOMER_ESTIMATE_DECIDED'],
      },
    ]);

    await expect(service.listRoleDefaults()).resolves.toEqual([
      { role: 'SERVICE_ADVISOR', enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED'] },
      { role: 'PARTS_CLERK', enabledEvents: [] },
      { role: 'MECHANIC', enabledEvents: [] },
    ]);
    expect(prisma.pushRoleDefault.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 't-1' },
    });
  });

  it('stores a default in the active tenant and refuses a role that cannot receive pushes', async () => {
    const { service, prisma } = setup();
    await service.updateRoleDefault('PARTS_CLERK', {
      enabledEvents: ['WORKSHOP_PART_REQUESTED'],
    });
    expect(prisma.pushRoleDefault.upsert).toHaveBeenCalledWith({
      where: { tenant_id_role: { tenant_id: 't-1', role: 'PARTS_CLERK' } },
      create: {
        tenant_id: 't-1',
        role: 'PARTS_CLERK',
        enabled_events: ['WORKSHOP_PART_REQUESTED'],
      },
      update: { enabled_events: ['WORKSHOP_PART_REQUESTED'] },
    });

    await expect(
      service.updateRoleDefault('SALES', { enabledEvents: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('shows device status and the events that apply: personal choice first, else the role default', async () => {
    const { service, prisma } = setup();
    prisma.employee.findMany.mockResolvedValue([
      { id: 'e1', name: 'Anna', role: 'SERVICE_ADVISOR', user_id: 'u1' },
      { id: 'e2', name: 'Bert', role: 'SERVICE_ADVISOR', user_id: 'u2' },
    ]);
    prisma.pushRoleDefault.findMany.mockResolvedValue([
      {
        role: 'SERVICE_ADVISOR',
        enabled_events: ['CUSTOMER_ESTIMATE_DECIDED'],
      },
    ]);
    prisma.pushPreference.findMany.mockResolvedValue([
      { user_id: 'u2', customized: true, enabled_events: [] },
    ]);
    prisma.pushDevice.groupBy.mockResolvedValue([{ user_id: 'u1' }]);

    await expect(service.teamOverview()).resolves.toEqual([
      {
        employeeId: 'e1',
        name: 'Anna',
        role: 'SERVICE_ADVISOR',
        deviceRegistered: true,
        activeEvents: ['CUSTOMER_ESTIMATE_DECIDED'],
        source: 'ROLE_DEFAULT',
      },
      {
        employeeId: 'e2',
        name: 'Bert',
        role: 'SERVICE_ADVISOR',
        deviceRegistered: false,
        activeEvents: [],
        source: 'PERSONAL',
      },
    ]);
  });
});
