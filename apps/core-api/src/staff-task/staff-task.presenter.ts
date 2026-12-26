import { type StaffTask } from '@prisma/client';
import type { StaffTaskResponseDto } from './staff-task.dto.js';
import {
  LINK_COLUMNS,
  STAFF_TASK_LINK_TYPES,
  lookupLink,
  type LinkLookup,
} from './staff-task.links.js';
import {
  awayReason,
  canReassignTask,
  canWorkTask,
  type MemberState,
} from './staff-task.people.js';
import { dueBucket, toDayString, type SiteClock } from './staff-task.time.js';

export type TaskRow = StaffTask & {
  site: { timezone: string; name: string };
};

export type PresentContext = {
  viewerMemberId: string | null;
  viewerRole: string | null;
  viewerSiteId: string;
  links: LinkLookup;
  members: Map<string, MemberState>;
  clockFor: (timeZone: string) => SiteClock;
};

/** What this caller may do with the task; nothing once it is done. */
function callerRights(task: TaskRow, context: PresentContext) {
  const open = task.status === 'OPEN';
  const caller = {
    memberId: context.viewerMemberId,
    role: context.viewerRole,
  };
  return {
    can_work: open && canWorkTask(task, caller),
    can_reassign: open && canReassignTask(task, caller),
    can_take:
      open &&
      !task.assignee_member_id &&
      task.assignee_role === context.viewerRole,
  };
}

/** The task as one caller sees it: links without the right to see them are only counted. */
export function presentTask(
  task: TaskRow,
  context: PresentContext,
): StaffTaskResponseDto {
  const links: StaffTaskResponseDto['links'] = [];
  let hidden = 0;
  for (const type of STAFF_TASK_LINK_TYPES) {
    const id = task[LINK_COLUMNS[type]];
    if (!id) continue;
    const record = lookupLink(context.links, type, id);
    if (record) links.push({ type, id, label: record.label });
    else hidden += 1;
  }
  const member = task.assignee_member_id
    ? context.members.get(task.assignee_member_id)
    : undefined;
  const customer = task.customer_id
    ? lookupLink(context.links, 'customer', task.customer_id)
    : undefined;
  const dueOn = toDayString(task.due_on);
  return {
    id: task.id,
    kind: task.kind,
    priority: task.priority,
    status: task.status,
    text: task.text,
    due_on: dueOn,
    due_time: task.due_time,
    bucket: dueBucket(
      { day: dueOn, time: task.due_time },
      context.clockFor(task.site.timezone),
    ),
    assignee_member_id: task.assignee_member_id,
    assignee_name: member?.name ?? null,
    assignee_role: task.assignee_role,
    ...callerRights(task, context),
    other_site_name:
      task.site_id === context.viewerSiteId ? null : task.site.name,
    links,
    hidden_links: hidden,
    phone: task.kind === 'CALLBACK' ? (customer?.phone ?? null) : null,
    call_attempts: task.call_attempts,
    result: task.result,
    is_new:
      !!context.viewerMemberId &&
      task.unread_member_ids.includes(context.viewerMemberId),
    away_reason:
      task.status === 'OPEN' ? awayReason(member, task.site_id) : null,
  };
}

const PRIORITY_RANK = { URGENT: 0, NORMAL: 1 } as const;

/** Earliest due first; on the same due moment urgent before normal. A task without a time comes after timed ones. */
export function compareTasks(a: TaskRow, b: TaskRow): number {
  return (
    a.due_on.getTime() - b.due_on.getTime() ||
    (a.due_time ?? '99:99').localeCompare(b.due_time ?? '99:99') ||
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
    a.created_at.getTime() - b.created_at.getTime()
  );
}
