import { describe, expect, it } from 'vitest';
import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopTaskStatus } from '@prisma/client';
import { DashboardRealtimeSiteStorage } from '../dashboard-realtime/dashboard-realtime-site.storage.js';
import {
  assertTaskAccessible,
  assertTaskAccessibleAndNotDone,
  assertTaskAtMemberSite,
  assertTaskNotDone,
  mechanicSiteWhere,
} from './mechanic-task-access.js';

describe('mechanic-task-access (AUT-2705, ADR-0022)', () => {
  const mechanicId = 'tech-1';
  const memberSiteIds = ['site-a', 'site-b'];

  const taskAt = (
    siteId: string | null,
    assignment: { task?: string | null; order?: string | null } = {},
  ) => ({
    id: 'task-1',
    status: WorkshopTaskStatus.IN_PROGRESS,
    mechanic_id: assignment.task === undefined ? mechanicId : assignment.task,
    bay_id: null,
    workshop_order: {
      mechanic_id: assignment.order === undefined ? null : assignment.order,
      bay_id: null,
      site_id: siteId,
    },
  });

  describe('assertTaskAccessible', () => {
    it('allows a directly assigned task at any member site, not only the active one', () => {
      expect(() =>
        assertTaskAccessible(
          taskAt('site-b'),
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).not.toThrow();
    });

    it('allows a task that inherits the mechanic from the order', () => {
      expect(() =>
        assertTaskAccessible(
          taskAt('site-a', { task: null, order: mechanicId }),
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).not.toThrow();
    });

    it('scopes the realtime events of the request to the site of the order', () => {
      assertTaskAccessible(
        taskAt('site-b'),
        'task-1',
        mechanicId,
        memberSiteIds,
      );
      expect(DashboardRealtimeSiteStorage.current()).toBe('site-b');
    });

    it('answers 404 for an unknown task', () => {
      expect(() =>
        assertTaskAccessible(null, 'task-1', mechanicId, memberSiteIds),
      ).toThrow(NotFoundException);
    });

    it('answers 404 (never 403) for an assigned task at a site without membership', () => {
      expect(() =>
        assertTaskAccessible(
          taskAt('site-other'),
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).toThrow(NotFoundException);
    });

    it('answers 404 when the membership is revoked or expired (no member sites)', () => {
      expect(() =>
        assertTaskAccessible(taskAt('site-a'), 'task-1', mechanicId, []),
      ).toThrow(NotFoundException);
    });

    it('answers 404 for a task at a member site that is assigned to another mechanic', () => {
      expect(() =>
        assertTaskAccessible(
          taskAt('site-a', { task: 'tech-2', order: mechanicId }),
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).toThrow(NotFoundException);
    });

    it('answers 404 for a task that is unassigned on task and order', () => {
      expect(() =>
        assertTaskAccessible(
          taskAt('site-a', { task: null, order: null }),
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).toThrow(NotFoundException);
    });

    it('answers 404 for an order without a site', () => {
      expect(() =>
        assertTaskAccessible(taskAt(null), 'task-1', mechanicId, memberSiteIds),
      ).toThrow(NotFoundException);
    });
  });

  describe('assertTaskAtMemberSite (back-office use of mechanic tools)', () => {
    it('does not need an assignment at a member site', () => {
      expect(() =>
        assertTaskAtMemberSite(
          taskAt('site-a', { task: 'tech-2', order: null }),
          'task-1',
          memberSiteIds,
        ),
      ).not.toThrow();
    });

    it('answers 404 at a site without membership', () => {
      expect(() =>
        assertTaskAtMemberSite(taskAt('site-other'), 'task-1', memberSiteIds),
      ).toThrow(NotFoundException);
    });
  });

  describe('mechanicSiteWhere', () => {
    it('limits the order to the member sites', () => {
      expect(mechanicSiteWhere(memberSiteIds)).toEqual({
        site_id: { in: ['site-a', 'site-b'] },
      });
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
      expect(() =>
        assertTaskAccessibleAndNotDone(
          taskAt('site-a'),
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).not.toThrow();
    });

    it('throws UnprocessableEntityException if completed', () => {
      expect(() =>
        assertTaskAccessibleAndNotDone(
          { ...taskAt('site-a'), status: WorkshopTaskStatus.DONE },
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).toThrow(UnprocessableEntityException);
    });

    it('answers 404 before the done check for a foreign site', () => {
      expect(() =>
        assertTaskAccessibleAndNotDone(
          { ...taskAt('site-other'), status: WorkshopTaskStatus.DONE },
          'task-1',
          mechanicId,
          memberSiteIds,
        ),
      ).toThrow(NotFoundException);
    });
  });
});
