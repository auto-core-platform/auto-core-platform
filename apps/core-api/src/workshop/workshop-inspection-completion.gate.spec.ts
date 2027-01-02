import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { assertPickerlChecklistComplete } from './workshop-inspection-completion.gate.js';

const txWith = (
  items: Array<{ passed: boolean | null; notes: string | null }>,
) =>
  ({
    workshopInspectionItem: { findMany: vi.fn().mockResolvedValue(items) },
  }) as unknown as Prisma.TransactionClient;

describe('assertPickerlChecklistComplete (AUT-3190)', () => {
  it('reads only the §57a checklist of this task within the tenant', async () => {
    const tx = txWith([]);
    await assertPickerlChecklistComplete(tx, 'tenant-1', 'task-1');
    expect(tx.workshopInspectionItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          workshop_inspection: {
            tenant_id: 'tenant-1',
            workshop_task_id: 'task-1',
            inspection_template: {
              tenant_id: 'tenant-1',
              code: 'PICKERL_57A_PREP',
            },
          },
        },
      }),
    );
  });

  it('refuses open points and names their number', async () => {
    const tx = txWith([
      { passed: false, notes: null },
      { passed: null, notes: null },
      { passed: null, notes: 'x' },
    ]);
    await expect(
      assertPickerlChecklistComplete(tx, 't', 'k'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_INSPECTION_ITEMS_OPEN', open: '2' },
    });
  });

  it.each([null, '', '   '])(
    'refuses a defect whose note is %o',
    async (notes) => {
      const tx = txWith([
        { passed: true, notes: null },
        { passed: false, notes },
      ]);
      await expect(
        assertPickerlChecklistComplete(tx, 't', 'k'),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'WORKSHOP_INSPECTION_DEFECT_NOTE_MISSING' },
      });
    },
  );

  it('accepts answered points with a noted defect', async () => {
    const tx = txWith([
      { passed: true, notes: null },
      { passed: false, notes: 'Bremsleitung korrodiert' },
    ]);
    await expect(
      assertPickerlChecklistComplete(tx, 't', 'k'),
    ).resolves.toBeUndefined();
  });
});
