import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTyreSetEventDetails } from './tyre-set-event-details.js';

const member = {
  user: {
    id: 'db-1',
    firebaseUid: 'uid-1',
    email: 'lukas@example.test',
    firstName: 'Lukas',
    lastName: null,
    employees: [],
  },
};

function event(id: string, eventType: string, extra: object = {}) {
  return {
    id,
    event_type: eventType,
    from_location_id: 'rack-a',
    to_location_id: 'rack-b',
    from_bin_label: null,
    bin_label: 'V-2',
    created_by_user_id: 'uid-1',
    ...extra,
  } as any;
}

const scope = { tenantId: 'tenant-1', siteId: 'site-1' };

describe('loadTyreSetEventDetails', () => {
  const locations = vi.fn<(args: unknown) => Promise<unknown[]>>();
  const members = vi.fn<(args: unknown) => Promise<unknown[]>>();
  const prisma = {
    storageLocation: { findMany: locations },
    tenantMember: { findMany: members },
  } as any;

  beforeEach(() => {
    locations.mockReset().mockResolvedValue([
      { id: 'rack-a', code: 'RL-A' },
      { id: 'rack-b', code: 'RL-B' },
    ]);
    members.mockReset().mockResolvedValue([member]);
  });

  it('names the sides per event type and reads racks and staff of the tenant only', async () => {
    const details = await loadTyreSetEventDetails(prisma, scope, [
      event('moved', 'MOVED', { from_bin_label: 'V-1' }),
      event('legacy', 'MOVED'),
      event('in', 'CHECK_IN'),
      event('out', 'CHECK_OUT'),
      event('gone', 'DISPOSED'),
      event('seen', 'INSPECTED'),
      event('seenOutside', 'INSPECTED', {
        from_location_id: null,
        to_location_id: null,
      }),
      event('owner', 'OWNER_CHANGED', { created_by_user_id: null }),
    ]);

    expect(details.get('moved')).toEqual({
      actorName: 'Lukas',
      fromPlace: 'RL-A · V-1',
      toPlace: 'RL-B · V-2',
    });
    expect(details.get('legacy')).toMatchObject({ fromPlace: 'RL-A' });
    expect(details.get('in')).toMatchObject({
      fromPlace: null,
      toPlace: 'RL-B · V-2',
    });
    for (const id of ['out', 'gone']) {
      expect(details.get(id)).toMatchObject({
        fromPlace: 'RL-A · V-2',
        toPlace: null,
      });
    }
    expect(details.get('seen')).toMatchObject({
      fromPlace: null,
      toPlace: 'RL-A · V-2',
    });
    expect(details.get('seenOutside')).toMatchObject({
      fromPlace: null,
      toPlace: null,
    });
    expect(details.get('owner')).toEqual({
      actorName: null,
      fromPlace: null,
      toPlace: null,
    });
    expect(locations).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
        }),
      }),
    );
    expect(members).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('asks nothing for a set without events', async () => {
    const details = await loadTyreSetEventDetails(prisma, scope, []);

    expect(details.size).toBe(0);
    expect(locations).not.toHaveBeenCalled();
    expect(members).not.toHaveBeenCalled();
  });
});
