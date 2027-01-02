import { describe, expect, it, vi } from 'vitest';
import { recordEditedBinChange } from './tyre-set-bin-change.js';

const stored = {
  id: 'set-1',
  status: 'IN_STORAGE' as const,
  location_id: 'rack-a',
  bin_label: 'V-1',
};

function setup(updatedCount = 1) {
  const updateMany = vi
    .fn<() => Promise<{ count: number }>>()
    .mockResolvedValue({ count: updatedCount });
  const create = vi
    .fn<(args: unknown) => Promise<unknown>>()
    .mockResolvedValue({});
  const closeMarks = vi
    .fn<(args: unknown) => Promise<unknown>>()
    .mockResolvedValue({ count: 1 });
  const run = (binLabel: string | null | undefined, existing: object = {}) =>
    recordEditedBinChange(
      {
        tyreSet: { updateMany },
        tyreSetEvent: { create },
        tyreSetPreparation: { updateMany: closeMarks },
      } as any,
      {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        existing: { ...stored, ...existing },
        dto: { binLabel },
        userId: 'uid-1',
        occurredAt: new Date(),
      },
    );
  return { run, create, closeMarks };
}

describe('recordEditedBinChange', () => {
  it('records a move inside the rack with the old and the new Fach', async () => {
    const { run, create, closeMarks } = setup();

    await run(' v-2 ');

    expect(closeMarks).toHaveBeenCalledTimes(1);

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        event_type: 'MOVED',
        from_location_id: 'rack-a',
        to_location_id: 'rack-a',
        from_bin_label: 'V-1',
        bin_label: 'V-2',
        created_by_user_id: 'uid-1',
      }),
    });
  });

  it.each([
    ['the Fach is not part of the edit', undefined, {}],
    ['the Fach stays the same', 'v-1', {}],
    ['the set is not in storage', 'V-2', { status: 'ON_VEHICLE' }],
    ['the set has no rack', 'V-2', { location_id: null }],
  ])('records nothing when %s', async (_case, binLabel, existing) => {
    const { run, create } = setup();

    await run(binLabel, existing);

    expect(create).not.toHaveBeenCalled();
  });

  it('refuses when the set changed since it was read', async () => {
    const { run, create } = setup(0);

    await expect(run('V-2')).rejects.toMatchObject({
      response: { code: 'TYRE_SET_STATE_CHANGED' },
    });
    expect(create).not.toHaveBeenCalled();
  });
});
