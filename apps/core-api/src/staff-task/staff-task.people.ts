import {
  LeaveRequestStatus,
  TenantMemberRole,
  type Prisma,
} from '@prisma/client';
import { fromDayString } from './staff-task.time.js';
import {
  MEMBER_ROLE_SELECT,
  memberRoleWhere,
  primaryRoleOf,
  type MemberRoleState,
} from '../permissions/member-roles.js';

/** Roles that work in the back office and therefore see the dashboard card. */
export const ASSIGNABLE_ROLES = [
  TenantMemberRole.OWNER,
  TenantMemberRole.ADMIN,
  TenantMemberRole.SALES,
  TenantMemberRole.ACCOUNTING,
] as const satisfies readonly TenantMemberRole[];

export function isManagerRole(role: string | null | undefined): boolean {
  return role === TenantMemberRole.OWNER || role === TenantMemberRole.ADMIN;
}

type TaskOwnership = {
  assignee_member_id: string | null;
  assignee_role: TenantMemberRole | null;
  created_by_member_id: string | null;
};
type Caller = { memberId: string | null; role: string | null };

/** Results are for the assignee, a holder of the role of an untaken task, or a manager. */
export function canWorkTask(task: TaskOwnership, caller: Caller): boolean {
  const own = task.assignee_member_id === caller.memberId;
  const ofMyRole =
    !task.assignee_member_id && task.assignee_role === caller.role;
  return own || ofMyRole || isManagerRole(caller.role);
}

/** Reassigning is for a manager, the creator or the assignee. */
export function canReassignTask(task: TaskOwnership, caller: Caller): boolean {
  return (
    isManagerRole(caller.role) ||
    task.created_by_member_id === caller.memberId ||
    task.assignee_member_id === caller.memberId
  );
}

type PeopleDb = Pick<
  Prisma.TransactionClient,
  'tenantMember' | 'siteMembership' | 'employee'
>;

export type TaskMember = {
  id: string;
  userId: string;
  name: string;
  role: TenantMemberRole;
};

const memberName = (user: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email;

const memberSelect = {
  id: true,
  user_id: true,
  ...MEMBER_ROLE_SELECT,
  is_active: true,
  user: { select: { firstName: true, lastName: true, email: true } },
} as const;

const toTaskMember = (
  row: MemberRoleState & {
    id: string;
    user_id: string;
      user: { firstName: string | null; lastName: string | null; email: string };
  },
): TaskMember => ({
  id: row.id,
  userId: row.user_id,
  name: memberName(row.user),
  // Only members with an assignable role are listed.
  role: primaryRoleOf(row)!,
});

/** Active back-office members with access to the site, i.e. everyone a task there can be given to. */
export async function listAssignableMembers(
  db: PeopleDb,
  tenantId: string,
  siteId: string,
): Promise<TaskMember[]> {
  const rows = await db.tenantMember.findMany({
    where: {
      tenant_id: tenantId,
      is_active: true,
      ...memberRoleWhere(ASSIGNABLE_ROLES),
      siteMemberships: { some: { site_id: siteId, is_active: true } },
    },
    select: memberSelect,
  });
  return rows.map(toTaskMember).sort((a, b) => a.name.localeCompare(b.name));
}

export type AwayReason = 'LEFT' | 'ABSENT';
export type MemberState = {
  name: string;
  /** Sites the member can still work at; empty once the membership is deactivated. */
  siteIds: ReadonlySet<string>;
  left: boolean;
  absent: boolean;
};

/** Names of assignees and whether they have left or are on booked leave on the given day. */
export async function loadMemberStates(
  db: PeopleDb,
  tenantId: string,
  memberIds: readonly string[],
  today: string,
): Promise<Map<string, MemberState>> {
  if (memberIds.length === 0) return new Map();
  const members = await db.tenantMember.findMany({
    where: { tenant_id: tenantId, id: { in: [...new Set(memberIds)] } },
    select: memberSelect,
  });
  const userIds = members.map((member) => member.user_id);
  const day = fromDayString(today);
  const [memberships, employees] = await Promise.all([
    db.siteMembership.findMany({
      where: {
        tenant_id: tenantId,
        user_id: { in: userIds },
        is_active: true,
      },
      select: { user_id: true, site_id: true },
    }),
    db.employee.findMany({
      where: { tenant_id: tenantId, user_id: { in: userIds } },
      select: {
        user_id: true,
        is_active: true,
        leaveRequests: {
          where: {
            status: LeaveRequestStatus.BOOKED,
            day_part: 'FULL',
            start_on: { lte: day },
            end_on: { gte: day },
          },
          select: { id: true },
        },
      },
    }),
  ]);
  return new Map(
    members.map((member) => {
      const employee = employees.filter((e) => e.user_id === member.user_id);
      const left =
        !member.is_active ||
        (employee.length > 0 && employee.every((e) => !e.is_active));
      return [
        member.id,
        {
          name: memberName(member.user),
          siteIds: new Set(
            left
              ? []
              : memberships
                  .filter((m) => m.user_id === member.user_id)
                  .map((m) => m.site_id),
          ),
          left,
          absent: employee.some((e) => e.leaveRequests.length > 0),
        },
      ];
    }),
  );
}

export function awayReason(
  state: MemberState | undefined,
  siteId: string,
): AwayReason | null {
  if (!state) return null;
  if (state.left || !state.siteIds.has(siteId)) return 'LEFT';
  return state.absent ? 'ABSENT' : null;
}
