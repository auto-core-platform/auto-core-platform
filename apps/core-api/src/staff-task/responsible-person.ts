import type { Prisma, TenantMemberRole } from '@prisma/client';
import {
  ASSIGNABLE_ROLES,
  awayReason,
  loadMemberStates,
} from './staff-task.people.js';
import { siteClock } from './staff-task.time.js';
import {
  MEMBER_ROLE_SELECT,
  primaryRoleOf,
} from '../permissions/member-roles.js';

type PeopleDb = Pick<
  Prisma.TransactionClient,
  'tenantMember' | 'siteMembership' | 'employee'
>;

type ResponsiblePerson = {
  tenantId: string;
  siteId: string;
  timeZone: string;
  /** The employee named on the record, for example the service advisor of an order. */
  employeeId: string | null | undefined;
  now: Date;
};

type ResponsibleMember = {
  memberId: string;
  userId: string;
  role: TenantMemberRole;
};

type TaskAssignee = Pick<ResponsibleMember, 'memberId' | 'userId'>;

/**
 * The login of the person responsible for a record, when that person can take care of it today (AUT-4906). Null for
 * nobody, no login, someone who left, has no access to the site or is on booked leave for the whole day there.
 */
export async function resolveResponsibleMember(
  db: PeopleDb,
  person: ResponsiblePerson,
): Promise<ResponsibleMember | null> {
  const { tenantId, employeeId } = person;
  if (!employeeId) return null;
  const employee = await db.employee.findFirst({
    where: { id: employeeId, tenant_id: tenantId, is_active: true },
    select: { user_id: true },
  });
  if (!employee?.user_id) return null;
  const member = await db.tenantMember.findFirst({
    where: {
      tenant_id: tenantId,
      user_id: employee.user_id,
      is_active: true,
    },
    select: { id: true, ...MEMBER_ROLE_SELECT },
  });
  const role = member && primaryRoleOf(member);
  if (!member || !role) return null;
  const today = siteClock(person.timeZone, person.now).day;
  const states = await loadMemberStates(db, tenantId, [member.id], today);
  const state = states.get(member.id);
  // `awayReason` reads an unknown state as present, so it is refused here.
  if (!state || awayReason(state, person.siteId)) return null;
  return { memberId: member.id, userId: employee.user_id, role };
}

/**
 * Who gets a task about a record: the responsible person when tasks can be given to their role, else the member behind
 * `fallbackUserId`. Null means nobody, then the caller names a role. The login tells the caller whether the person who
 * causes the task gets it, because nobody needs a notice about their own task.
 */
export async function resolveTaskAssignee(
  db: PeopleDb,
  person: ResponsiblePerson & { fallbackUserId: string | null },
): Promise<TaskAssignee | null> {
  const responsible = await resolveResponsibleMember(db, person);
  const assignable: readonly TenantMemberRole[] = ASSIGNABLE_ROLES;
  if (responsible && assignable.includes(responsible.role)) {
    return { memberId: responsible.memberId, userId: responsible.userId };
  }
  if (!person.fallbackUserId) return null;
  const member = await db.tenantMember.findFirst({
    where: {
      tenant_id: person.tenantId,
      user_id: person.fallbackUserId,
      is_active: true,
    },
    select: { id: true },
  });
  return member ? { memberId: member.id, userId: person.fallbackUserId } : null;
}
