import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { MechanicCheckInService } from './mechanic-check-in.service.js';

const MECHANIC_ID = 'mechanic-1';

function build(
  overrides: { mechanicId?: string; checkIn?: unknown; media?: unknown[] } = {},
) {
  const prisma = {
    workshopTask: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'task-1',
        mechanic_id: overrides.mechanicId ?? MECHANIC_ID,
        bay_id: null,
        workshop_order: {
          id: 'order-1',
          mechanic_id: null,
          bay_id: null,
          site_id: 'site-1',
          status: 'IN_PROGRESS',
          aborted_at: null,
        },
      }),
    },
    workshopCheckIn: {
      findFirst: vi.fn().mockResolvedValue(overrides.checkIn ?? null),
    },
    workshopMedia: {
      findMany: vi.fn().mockResolvedValue(overrides.media ?? []),
    },
  };
  const storage = {
    generateSignedReadUrl: vi.fn((_bucket: string, key: string) =>
      Promise.resolve(`https://signed/${key}`),
    ),
  };
  const service = new MechanicCheckInService(
    prisma as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    { memberSiteIds: () => Promise.resolve(['site-1']) } as never,
    storage as never,
  );
  return { service, prisma };
}

const checkIn = (damages: unknown[]) => ({
  id: 'check-in-1',
  warning_lights: ['Motorleuchte'],
  key_count: 2,
  odometer: 61000,
  damage_markers_json: damages,
});

describe('MechanicCheckInService', () => {
  it('returns null while there is no completed check-in', async () => {
    const { service, prisma } = build();

    await expect(service.getCheckIn(MECHANIC_ID, 'task-1')).resolves.toEqual({
      checkIn: null,
    });
    expect(prisma.workshopCheckIn.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          workshop_order_id: 'order-1',
          status: 'COMPLETED',
        },
      }),
    );
  });

  it('returns the vehicle state with the damage photos, never the signature', async () => {
    const { service, prisma } = build({
      checkIn: checkIn([
        {
          id: 'd1',
          zone_id: 'BONNET',
          type: 'SCRATCH',
          note: 'alt',
          media_ids: ['m1', 'gone'],
        },
        { id: 'd2', zone_id: 'ROOF', type: 'DENT' },
      ]),
      media: [
        {
          id: 'm1',
          mime_type: 'image/jpeg',
          storage_bucket: 'b',
          storage_key: 'k1',
        },
      ],
    });

    await expect(service.getCheckIn(MECHANIC_ID, 'task-1')).resolves.toEqual({
      checkIn: {
        warningLights: ['Motorleuchte'],
        keyCount: 2,
        odometer: 61000,
        damages: [
          {
            id: 'd1',
            zoneId: 'BONNET',
            type: 'SCRATCH',
            note: 'alt',
            photoUrls: ['https://signed/k1'],
          },
          { id: 'd2', zoneId: 'ROOF', type: 'DENT', note: '', photoUrls: [] },
        ],
      },
    });
    expect(prisma.workshopMedia.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          check_in_id: 'check-in-1',
          purpose: 'CHECK_IN',
          id: { in: ['m1', 'gone'] },
        },
      }),
    );
  });

  it('reads no media when no damage has a photo', async () => {
    const { service, prisma } = build({ checkIn: checkIn([]) });

    const result = await service.getCheckIn(MECHANIC_ID, 'task-1');

    expect(result.checkIn?.damages).toEqual([]);
    expect(prisma.workshopMedia.findMany).not.toHaveBeenCalled();
  });

  it("answers 404 for a colleague's task and reads no check-in", async () => {
    const { service, prisma } = build({ mechanicId: 'other' });

    await expect(service.getCheckIn(MECHANIC_ID, 'task-1')).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.workshopCheckIn.findFirst).not.toHaveBeenCalled();
  });
});
