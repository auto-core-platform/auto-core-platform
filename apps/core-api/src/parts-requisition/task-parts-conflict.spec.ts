import { describe, expect, it } from 'vitest';
import { WorkshopPartLineExecutionStatus } from '@prisma/client';
import {
  TASK_HAS_OPEN_PART_REQUEST,
  taskPartsBlockedConflict,
  WORKSHOP_TASK_PARTS_INCOMPLETE,
  type BlockingPartLine,
} from './task-parts-conflict.js';
import {
  isPartLineBlockingCompletion,
  isTaskBlockedByParts,
  listBlockingPartLineIds,
} from './parts-requisition.helpers.js';

const line = (
  id: string,
  status: WorkshopPartLineExecutionStatus | null,
  catalogItemId: string | null,
  overrides: Partial<BlockingPartLine> = {},
): BlockingPartLine => ({
  id,
  item_no: 'BP-1014-ZF',
  description: 'Bremsbelag',
  quantity: 2,
  part_execution_status: status,
  catalog_item_id: catalogItemId,
  ...overrides,
});

describe('taskPartsBlockedConflict', () => {
  it('names the picked-but-not-issued part with number and quantity under WORKSHOP_TASK_PARTS_INCOMPLETE', () => {
    const lines = [line('l1', WorkshopPartLineExecutionStatus.STAGED, 'cat-1')];
    const error = taskPartsBlockedConflict(
      lines,
      listBlockingPartLineIds(lines, []),
      WORKSHOP_TASK_PARTS_INCOMPLETE,
      'incomplete',
    );
    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).toMatchObject({
      code: 'WORKSHOP_TASK_PARTS_INCOMPLETE',
      parts: 'BP-1014-ZF Bremsbelag ×2',
    });
  });

  it('answers an open free-text request with TASK_HAS_OPEN_PART_REQUEST and lists only the requests', () => {
    const lines = [
      line('l1', WorkshopPartLineExecutionStatus.PENDING_PICK, 'cat-1'),
      line('l2', WorkshopPartLineExecutionStatus.REQUESTED, null, {
        item_no: null,
        description: 'Wischerblatt',
        quantity: 1,
      }),
    ];
    const error = taskPartsBlockedConflict(
      lines,
      listBlockingPartLineIds(lines, []),
      WORKSHOP_TASK_PARTS_INCOMPLETE,
      'incomplete',
    );
    expect(error.getResponse()).toMatchObject({
      code: TASK_HAS_OPEN_PART_REQUEST,
      parts: 'Wischerblatt ×1',
    });
  });
});

describe('part blocker predicate (dialog = server)', () => {
  it.each([
    [WorkshopPartLineExecutionStatus.PENDING_PICK, 'cat-1', true],
    [WorkshopPartLineExecutionStatus.STAGED, 'cat-1', true],
    [WorkshopPartLineExecutionStatus.REQUESTED, null, true],
    [WorkshopPartLineExecutionStatus.CONSUMED, 'cat-1', false],
    [WorkshopPartLineExecutionStatus.CANCELLED, null, false],
    [null, null, false],
  ])('status %s (catalog %s) blocks: %s', (status, catalogId, blocks) => {
    const lines = [line('l1', status, catalogId)];
    expect(isPartLineBlockingCompletion(lines[0])).toBe(blocks);
    expect(isTaskBlockedByParts({ lines, reservations: [] })).toBe(blocks);
    expect(listBlockingPartLineIds(lines, []).has('l1')).toBe(blocks);
  });
});
