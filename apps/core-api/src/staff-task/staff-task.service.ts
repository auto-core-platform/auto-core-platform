import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  StaffTaskKind,
  StaffTaskPriority,
  StaffTaskResult,
  StaffTaskStatus,
  type Prisma,
  type TenantMemberRole,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  AssignStaffTaskDto,
  CreateStaffTaskDto,
  MyStaffTasksResponseDto,
  StaffTaskAssigneesResponseDto,
  StaffTaskLinkQueryDto,
  StaffTaskListResponseDto,
  StaffTaskNoticeResponseDto,
  StaffTaskResponseDto,
  StaffTaskResultDto,
} from './staff-task.dto.js';
import { listExpiredBillHolds } from './staff-task.bill-holds.js';
import { listOpenCashItems } from './staff-task.cash-items.js';
import { listOwnFollowUps } from './staff-task.follow-ups.js';
import {
  LINK_COLUMNS,
  STAFF_TASK_LINK_TYPES,
  loadLinks,
  lookupLink,
  type LinkIds,
  type LinkViewer,
} from './staff-task.links.js';
import {
  ASSIGNABLE_ROLES,
  canReassignTask,
  canWorkTask,
  isManagerRole,
  listAssignableMembers,
  loadMemberStates,
} from './staff-task.people.js';
import {
  compareTasks,
  presentTask,
  type TaskRow,
} from './staff-task.presenter.js';
import {
  fromDayString,
  isPlausibleDueDay,
  siteClock,
  toDayString,
} from './staff-task.time.js';
import {
  MEMBER_ROLE_SELECT,
  primaryRoleOf,
} from '../permissions/member-roles.js';

type Viewer = LinkViewer & {
  userId: string;
  memberId: string;
  role: TenantMemberRole;
  siteId: string;
  timeZone: string;
};

const taskInclude = {
  site: { select: { timezone: true, name: true } },
} as const;

type Assignment = {
  assignee_member_id: string | null;
  assignee_role: TenantMemberRole | null;
};

@Injectable()
export class StaffTaskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly permissions: PermissionResolver,
    private readonly audit: AuditService,
  ) {}

  /** The open tasks of the caller and of their role, the caller's follow-ups and, for managers, orphaned tasks. */
  async mine(): Promise<MyStaffTasksResponseDto> {
    const viewer = await this.viewer();
    const now = new Date();
    const [own, assigned, followUps, cashItems, billHolds] = await Promise.all([
      this.findTasks(viewer, {
        status: StaffTaskStatus.OPEN,
        OR: [
          { assignee_member_id: viewer.memberId },
          { assignee_member_id: null, assignee_role: viewer.role },
        ],
      }),
      isManagerRole(viewer.role)
        ? this.findTasks(viewer, {
            status: StaffTaskStatus.OPEN,
            assignee_member_id: { not: null },
            NOT: { assignee_member_id: viewer.memberId },
          })
        : Promise.resolve([]),
      listOwnFollowUps(
        this.prisma,
        {
          tenantId: viewer.tenantId,
          siteIds: viewer.siteIds,
          memberId: viewer.memberId,
        },
        siteClock(viewer.timeZone, now),
        now,
      ),
      listOpenCashItems(this.prisma, viewer),
      listExpiredBillHolds(this.prisma, this.siteContext, viewer, now),
    ]);
    const [tasks, others] = await Promise.all([
      this.present(viewer, own, now),
      this.present(viewer, assigned, now),
    ]);
    return {
      tasks,
      follow_ups: followUps,
      cash_items: cashItems,
      bill_holds: billHolds,
      for_reassignment: others.filter((task) => task.away_reason !== null),
    };
  }

  /** Open tasks of one record, for its page. */
  async listForRecord(
    query: StaffTaskLinkQueryDto,
  ): Promise<StaffTaskListResponseDto> {
    const viewer = await this.viewer();
    const where: LinkIds = {};
    for (const type of STAFF_TASK_LINK_TYPES) {
      const column = LINK_COLUMNS[type];
      if (query[column]) where[column] = query[column];
    }
    if (Object.keys(where).length !== 1) {
      throw new BadRequestException('Exactly one linked record is required.');
    }
    await this.assertLinksVisible(viewer, where);
    const rows = await this.findTasks(viewer, {
      ...(where as Prisma.StaffTaskWhereInput),
      status: StaffTaskStatus.OPEN,
    });
    return { data: await this.present(viewer, rows, new Date()) };
  }

  /** People at the active site, or at the site of the task that is being reassigned. */
  async assignees(taskId?: string): Promise<StaffTaskAssigneesResponseDto> {
    const viewer = await this.viewer();
    const siteId = taskId
      ? (await this.findTask(viewer, taskId)).site_id
      : viewer.siteId;
    const members = await listAssignableMembers(
      this.prisma,
      viewer.tenantId,
      siteId,
    );
    return {
      members: members.map(({ id, name, role }) => ({ id, name, role })),
      roles: [...ASSIGNABLE_ROLES],
      me: viewer.memberId,
    };
  }

  async create(dto: CreateStaffTaskDto): Promise<StaffTaskResponseDto> {
    const viewer = await this.viewer();
    const now = new Date();
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Task text cannot be empty.');
    this.assertDueDay(dto.due_on, viewer.timeZone, now);
    const assignment = await this.resolveAssignment(viewer, viewer.siteId, dto);
    const links = await this.resolveLinks(viewer, dto);
    const unread = await this.recipients(viewer, viewer.siteId, assignment);

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.staffTask.create({
        data: {
          tenant_id: viewer.tenantId,
          site_id: viewer.siteId,
          kind: dto.kind ?? StaffTaskKind.TASK,
          priority: dto.priority ?? StaffTaskPriority.NORMAL,
          text,
          due_on: fromDayString(dto.due_on),
          due_time: dto.due_time ?? null,
          ...assignment,
          ...links,
          unread_member_ids: unread,
          created_by_member_id: viewer.memberId,
        },
        include: taskInclude,
      });
      await this.record(viewer, AuditLogAction.CREATE, created, tx);
      return created;
    });
    return this.presentOne(viewer, row, now);
  }

  /** Claims an untaken role task; the conditional update lets exactly one of two concurrent callers win. */
  async take(id: string): Promise<StaffTaskResponseDto> {
    const viewer = await this.viewer();
    const task = await this.findTask(viewer, id);
    if (task.assignee_role !== viewer.role) {
      throw new ForbiddenException('This task is not for your role.');
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.staffTask.updateMany({
        where: {
          id,
          tenant_id: viewer.tenantId,
          status: StaffTaskStatus.OPEN,
          assignee_member_id: null,
        },
        data: {
          assignee_member_id: viewer.memberId,
          unread_member_ids: [],
        },
      });
      if (claimed.count !== 1) throw taskAlreadyTaken();
      return this.reload(viewer, id, AuditLogAction.UPDATE, tx);
    });
    return this.presentOne(viewer, row, new Date());
  }

  /** One tap on a callback or task: reached and done close it, not reached moves it to a new time. */
  async recordResult(
    id: string,
    dto: StaffTaskResultDto,
  ): Promise<StaffTaskResponseDto> {
    const viewer = await this.viewer();
    const task = await this.findTask(viewer, id);
    this.assertCanWork(viewer, task);
    const now = new Date();
    if (
      dto.result !== StaffTaskResult.DONE &&
      task.kind !== StaffTaskKind.CALLBACK
    ) {
      throw new BadRequestException('Only a callback has a call result.');
    }
    const change = this.resultChange(viewer, task, dto, now);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.staffTask.updateMany({
        where: {
          id,
          tenant_id: viewer.tenantId,
          status: StaffTaskStatus.OPEN,
          assignee_member_id: task.assignee_member_id,
        },
        data: change,
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'The task was changed in the meantime. Reload and try again.',
        );
      }
      return this.reload(viewer, id, AuditLogAction.UPDATE, tx);
    });
    return this.presentOne(viewer, row, now);
  }

  /** Gives the task to another person or role; allowed for managers, its creator and its assignee. */
  async assign(
    id: string,
    dto: AssignStaffTaskDto,
  ): Promise<StaffTaskResponseDto> {
    const viewer = await this.viewer();
    const task = await this.findTask(viewer, id);
    if (!canReassignTask(task, viewer)) {
      throw new ForbiddenException('Only a manager can reassign this task.');
    }
    const assignment = await this.resolveAssignment(viewer, task.site_id, dto);
    const unread = await this.recipients(viewer, task.site_id, assignment);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.staffTask.updateMany({
        where: {
          id,
          tenant_id: viewer.tenantId,
          status: StaffTaskStatus.OPEN,
        },
        data: { ...assignment, unread_member_ids: unread },
      });
      if (updated.count !== 1) {
        throw new ConflictException('The task is already done.');
      }
      return this.reload(viewer, id, AuditLogAction.UPDATE, tx);
    });
    return this.presentOne(viewer, row, new Date());
  }

  async notices(): Promise<StaffTaskNoticeResponseDto> {
    const viewer = await this.viewer();
    const unread = await this.prisma.staffTask.count({
      where: this.unreadWhere(viewer),
    });
    return { unread };
  }

  async markNoticesRead(): Promise<StaffTaskNoticeResponseDto> {
    const viewer = await this.viewer();
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.staffTask.findMany({
        where: this.unreadWhere(viewer),
        select: { id: true, unread_member_ids: true },
      });
      for (const row of rows) {
        await tx.staffTask.updateMany({
          where: { id: row.id, tenant_id: viewer.tenantId },
          data: {
            unread_member_ids: row.unread_member_ids.filter(
              (memberId) => memberId !== viewer.memberId,
            ),
          },
        });
      }
    });
    return { unread: 0 };
  }

  private unreadWhere(viewer: Viewer): Prisma.StaffTaskWhereInput {
    return {
      tenant_id: viewer.tenantId,
      site_id: { in: [...viewer.siteIds] },
      status: StaffTaskStatus.OPEN,
      unread_member_ids: { has: viewer.memberId },
    };
  }

  private async viewer(): Promise<Viewer> {
    const user = this.tenantContext.getAuthenticatedUser();
    const tenantId = await this.tenantContext.getTenantId();
    const [access, member, site, siteIds] = await Promise.all([
      user ? this.permissions.resolveUser(user) : null,
      this.prisma.tenantMember.findFirst({
        where: {
          tenant_id: tenantId,
          is_active: true,
          user: { firebaseUid: user?.userId ?? '' },
        },
        select: { id: true, ...MEMBER_ROLE_SELECT },
      }),
      this.siteContext.getSite(),
      this.siteContext.listAuthorizedSiteIds(),
    ]);
    const role = member && primaryRoleOf(member);
    if (!user || !access || !member || !role) {
      throw new ForbiddenException('Active tenant membership is required.');
    }
    return {
      tenantId,
      userId: user.userId,
      memberId: member.id,
      role,
      siteId: site.id,
      timeZone: site.timezone,
      siteIds,
      permissions: access.permissions,
    };
  }

  private findTasks(
    viewer: Viewer,
    where: Prisma.StaffTaskWhereInput,
  ): Promise<TaskRow[]> {
    return this.prisma.staffTask.findMany({
      where: {
        AND: [
          where,
          { tenant_id: viewer.tenantId, site_id: { in: [...viewer.siteIds] } },
        ],
      },
      include: taskInclude,
    });
  }

  private async findTask(viewer: Viewer, id: string): Promise<TaskRow> {
    const [task] = await this.findTasks(viewer, { id });
    if (!task) throw new NotFoundException('Task not found.');
    return task;
  }

  private async reload(
    viewer: Viewer,
    id: string,
    action: AuditLogAction,
    tx: Prisma.TransactionClient,
  ): Promise<TaskRow> {
    const row = await tx.staffTask.findFirstOrThrow({
      where: { id, tenant_id: viewer.tenantId },
      include: taskInclude,
    });
    await this.record(viewer, action, row, tx);
    return row;
  }

  /** The text never reaches the audit log: only the structured values of the task. */
  private record(
    viewer: Viewer,
    action: AuditLogAction,
    task: TaskRow,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    return this.audit.recordTenantMutation(
      {
        entityType: 'StaffTask',
        entityId: task.id,
        action,
        actorUserId: viewer.userId,
        after: {
          status: task.status,
          due_on: toDayString(task.due_on),
          due_time: task.due_time,
          result: task.result,
          assignee_member_id: task.assignee_member_id,
          assignee_role: task.assignee_role,
          customer_id: task.customer_id,
        },
      },
      tx,
    );
  }

  private async present(
    viewer: Viewer,
    rows: TaskRow[],
    now: Date,
  ): Promise<StaffTaskResponseDto[]> {
    const [links, members] = await Promise.all([
      loadLinks(this.prisma, viewer, rows),
      loadMemberStates(
        this.prisma,
        viewer.tenantId,
        rows.flatMap((row) => row.assignee_member_id ?? []),
        siteClock(viewer.timeZone, now).day,
      ),
    ]);
    return [...rows].sort(compareTasks).map((row) =>
      presentTask(row, {
        viewerMemberId: viewer.memberId,
        viewerRole: viewer.role,
        viewerSiteId: viewer.siteId,
        links,
        members,
        clockFor: (timeZone) => siteClock(timeZone, now),
      }),
    );
  }

  private async presentOne(
    viewer: Viewer,
    row: TaskRow,
    now: Date,
  ): Promise<StaffTaskResponseDto> {
    const [task] = await this.present(viewer, [row], now);
    return task;
  }

  private assertDueDay(day: string, timeZone: string, now: Date): void {
    if (!isPlausibleDueDay(day, siteClock(timeZone, now).day)) {
      throw new BadRequestException(
        'due_on must be a valid day from today up to one year ahead.',
      );
    }
  }

  /** Without a choice the task is for the caller. */
  private async resolveAssignment(
    viewer: Viewer,
    siteId: string,
    dto: AssignStaffTaskDto,
  ): Promise<Assignment> {
    if (dto.assignee_member_id && dto.assignee_role) {
      throw new BadRequestException('Assign either a person or a role.');
    }
    if (dto.assignee_role) {
      return { assignee_member_id: null, assignee_role: dto.assignee_role };
    }
    const memberId = dto.assignee_member_id ?? viewer.memberId;
    const members = await listAssignableMembers(
      this.prisma,
      viewer.tenantId,
      siteId,
    );
    if (!members.some((member) => member.id === memberId)) {
      throw new BadRequestException('This person cannot take tasks here.');
    }
    return { assignee_member_id: memberId, assignee_role: null };
  }

  /** Who gets the in-app notice: the person, or every holder of the role; never the one who assigned it. */
  private async recipients(
    viewer: Viewer,
    siteId: string,
    assignment: Assignment,
  ): Promise<string[]> {
    const ids = assignment.assignee_member_id
      ? [assignment.assignee_member_id]
      : (await listAssignableMembers(this.prisma, viewer.tenantId, siteId))
          .filter((member) => member.role === assignment.assignee_role)
          .map((member) => member.id);
    return ids.filter((id) => id !== viewer.memberId);
  }

  private async assertLinksVisible(
    viewer: Viewer,
    ids: LinkIds,
  ): Promise<Awaited<ReturnType<typeof loadLinks>>> {
    const lookup = await loadLinks(this.prisma, viewer, [ids]);
    for (const type of STAFF_TASK_LINK_TYPES) {
      const id = ids[LINK_COLUMNS[type]];
      if (id && !lookupLink(lookup, type, id)) {
        throw new NotFoundException('Linked record not found.');
      }
    }
    return lookup;
  }

  /**
   * Validates the links and fills in the customer of a linked record, so the task shows on the customer page, moves
   * with a customer merge and is covered by the privacy deletion.
   */
  private async resolveLinks(
    viewer: Viewer,
    dto: StaffTaskLinkQueryDto,
  ): Promise<LinkIds> {
    const ids: LinkIds = {};
    for (const type of STAFF_TASK_LINK_TYPES) {
      const column = LINK_COLUMNS[type];
      if (dto[column]) ids[column] = dto[column];
    }
    const lookup = await this.assertLinksVisible(viewer, ids);
    if (!ids.customer_id) {
      const derived = STAFF_TASK_LINK_TYPES.map((type) => {
        const id = ids[LINK_COLUMNS[type]];
        return id ? lookupLink(lookup, type, id)?.customerId : null;
      }).find(Boolean);
      if (derived) ids.customer_id = derived;
    }
    return ids;
  }

  private assertCanWork(viewer: Viewer, task: TaskRow): void {
    if (!canWorkTask(task, viewer)) {
      throw new ForbiddenException('This task belongs to someone else.');
    }
  }

  private resultChange(
    viewer: Viewer,
    task: TaskRow,
    dto: StaffTaskResultDto,
    now: Date,
  ): Prisma.StaffTaskUncheckedUpdateManyInput {
    // Working on an untaken role task takes it, so a colleague does not call the same customer again.
    const assignee = task.assignee_member_id ?? viewer.memberId;
    const attempt =
      dto.result === StaffTaskResult.DONE
        ? {}
        : { call_attempts: { increment: 1 }, last_attempt_at: now };
    if (dto.result === StaffTaskResult.NOT_REACHED) {
      if (!dto.due_on) {
        throw new BadRequestException('A new day is required.');
      }
      this.assertDueDay(dto.due_on, task.site.timezone, now);
      return {
        ...attempt,
        result: dto.result,
        due_on: fromDayString(dto.due_on),
        due_time: dto.due_time ?? null,
        assignee_member_id: assignee,
        unread_member_ids: [],
      };
    }
    return {
      ...attempt,
      result: dto.result,
      status: StaffTaskStatus.DONE,
      completed_at: now,
      completed_by_member_id: viewer.memberId,
      assignee_member_id: assignee,
      unread_member_ids: [],
    };
  }
}

function taskAlreadyTaken(): ConflictException {
  return new ConflictException({
    code: 'STAFF_TASK_ALREADY_TAKEN',
    message: 'A colleague has already taken this task.',
  });
}
