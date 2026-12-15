import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopTaskStatus } from '@prisma/client';
import {
  assertTaskAccessible,
  assertTaskAccessibleAndNotDone,
  assertTaskAssignedToMechanic,
  assertTaskNotDone,
} from './mechanic-task-access.js';

describe('mechanic-task-access', () => {
  const mechanicId = 'tech-1';
  const otherMechanicId = 'tech-2';

  describe('assertTaskAssignedToMechanic', () => {
    it('allows task directly assigned to mechanic', () => {
      expect(() =>
        assertTaskAssignedToMechanic(
          {
            id: 'task-1',
            mechanic_id: mechanicId,
            bay_id: null,
            workshop_order: { mechanic_id: null, bay_id: null },
          },
          mechanicId,
        ),
      ).not.toThrow();
    });

    it('allows task inheriting mechanic from workshop order', () => {
      expect(() =>
        assertTaskAssignedToMechanic(
          {
            id: 'task-1',
            mechanic_id: null,
            bay_id: null,
            workshop_order: { mechanic_id: mechanicId, bay_id: null },
          },
          mechanicId,
        ),
      ).not.toThrow();
    });

    it('throws ForbiddenException when assigned to another mechanic', () => {
      expect(() =>
        assertTaskAssignedToMechanic(
          {
            id: 'task-1',
            mechanic_id: otherMechanicId,
            bay_id: null,
            workshop_order: { mechanic_id: mechanicId, bay_id: null },
          },
          mechanicId,
        ),
      ).toThrow(ForbiddenException);
    });

    it('throws ForbiddenException when unassigned on both task and order', () => {
      expect(() =>
        assertTaskAssignedToMechanic(
          {
            id: 'task-1',
            mechanic_id: null,
            bay_id: null,
            workshop_order: { mechanic_id: null, bay_id: null },
          },
          mechanicId,
        ),
      ).toThrow(ForbiddenException);
    });
  });

  describe('assertTaskAccessible', () => {
    it('throws NotFoundException when task is null', () => {
      expect(() => assertTaskAccessible(null, 'task-1', mechanicId)).toThrow(
        NotFoundException,
      );
    });

    it('asserts assignment when task exists', () => {
      const task = {
        id: 'task-1',
        mechanic_id: mechanicId,
        bay_id: null,
        workshop_order: { mechanic_id: null, bay_id: null },
      };
      expect(() =>
        assertTaskAccessible(task, 'task-1', mechanicId),
      ).not.toThrow();
    });
  });

  describe('assertTaskNotDone', () => {
    it('throws TASK_ALREADY_COMPLETED without an id in the text when status is DONE', () => {
      let thrown: unknown;
      try {
        assertTaskNotDone(WorkshopTaskStatus.DONE);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(UnprocessableEntityException);
      const body = (thrown as UnprocessableEntityException).getResponse() as {
        code: string;
        message: string;
      };
      expect(body.code).toBe('TASK_ALREADY_COMPLETED');
      expect(body.message).not.toMatch(/[0-9a-f]{8}-|task-1/i);
    });

    it('does not throw when status is not DONE', () => {
      expect(() =>
        assertTaskNotDone(WorkshopTaskStatus.IN_PROGRESS),
      ).not.toThrow();
    });
  });

  describe('assertTaskAccessibleAndNotDone', () => {
    it('validates accessibility and not done status', () => {
      const task = {
        id: 'task-1',
        status: WorkshopTaskStatus.IN_PROGRESS,
        mechanic_id: mechanicId,
        bay_id: null,
        workshop_order: { mechanic_id: null, bay_id: null },
      };
      expect(() =>
        assertTaskAccessibleAndNotDone(task, 'task-1', mechanicId),
      ).not.toThrow();
    });

    it('throws UnprocessableEntityException if completed', () => {
      const task = {
        id: 'task-1',
        status: WorkshopTaskStatus.DONE,
        mechanic_id: mechanicId,
        bay_id: null,
        workshop_order: { mechanic_id: null, bay_id: null },
      };
      expect(() =>
        assertTaskAccessibleAndNotDone(task, 'task-1', mechanicId),
      ).toThrow(UnprocessableEntityException);
    });
  });
});
