import { describe, expect, it } from 'vitest';
import { isDemoMutationAllowed } from '../landing-demo-access/demo-role-restrictions.js';
import { WORKSHOP_OPERATIONS } from './operation-table.workshop.js';

describe('payer change access (AUT-4749)', () => {
  const task = 'WorkshopOrderTasksController';

  it.each([
    ['previewPayerChange', 'preview'],
    ['undoPayerChange', 'undo'],
  ])(
    '%s is open to everyone who may change the payer, demo members included',
    (handler, path) => {
      expect(WORKSHOP_OPERATIONS[`${task}.${handler}`]).toEqual(
        WORKSHOP_OPERATIONS[`${task}.updateTask`],
      );
      expect(
        isDemoMutationAllowed(
          'POST',
          `/api/workshop/orders/wo-1/tasks/t-1/price-change/${path}`,
        ),
      ).toBe(true);
    },
  );
});
