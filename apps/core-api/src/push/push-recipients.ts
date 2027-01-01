import {
  EmployeeRole,
  NotificationEventType,
  type Prisma,
} from '@prisma/client';
import { resolveResponsibleMember } from '../staff-task/responsible-person.js';

export interface PushRecipientQuery {
  tenantId: string;
  siteId: string;
  eventType: NotificationEventType;
  /** The order the event is about; its service advisor then gets the push instead of all service advisors. */
  workshopOrderId?: string;
  /** Employees (for example the assigned mechanics) who get the push besides the service advisors. */
  extraEmployeeIds?: string[];
}

/** Events whose recipients are not just the service advisors. */
const ELIGIBLE_ROLES: Partial<Record<NotificationEventType, EmployeeRole[]>> = {
  [NotificationEventType.WORKSHOP_PART_REQUESTED]: [
    EmployeeRole.SERVICE_ADVISOR,
    EmployeeRole.PARTS_CLERK,
  ],
  [NotificationEventType.STOCK_TRANSFER_CANCELLED]: [EmployeeRole.PARTS_CLERK],
  [NotificationEventType.STOCK_TRANSFER_DISCREPANCY]: [
    EmployeeRole.PARTS_CLERK,
  ],
};

type OrderAdvisor = { employeeId: string; userId: string };

/**
 * The service advisor of the order as a push recipient (AUT-4906). Null when the event is not for service advisors, or
 * the order has no advisor who is there today; then all service advisors stay the recipients.
 */
async function loadOrderAdvisor(
  tx: Prisma.TransactionClient,
  query: PushRecipientQuery,
  eligibleRoles: EmployeeRole[],
  now: Date,
): Promise<OrderAdvisor | null> {
  const { tenantId, siteId, workshopOrderId } = query;
  if (!workshopOrderId) return null;
  if (!eligibleRoles.includes(EmployeeRole.SERVICE_ADVISOR)) return null;
  const order = await tx.workshopOrder.findFirst({
    where: { id: workshopOrderId, tenant_id: tenantId, site_id: siteId },
    select: {
      service_advisor_id: true,
      site: { select: { timezone: true } },
    },
  });
  if (!order?.site || !order.service_advisor_id) return null;
  const member = await resolveResponsibleMember(tx, {
    tenantId,
    siteId,
    timeZone: order.site.timezone,
    employeeId: order.service_advisor_id,
    now,
  });
  return (
    member && { employeeId: order.service_advisor_id, userId: member.userId }
  );
}

/**
 * Whether the advisor is a recipient and has a device. The sender suppresses a push without a device only later, when
 * nobody else can be added any more.
 */
async function reachesAdvisor(
  tx: Prisma.TransactionClient,
  tenantId: string,
  advisor: OrderAdvisor,
  recipients: string[],
): Promise<boolean> {
  if (!recipients.includes(advisor.userId)) return false;
  const device = await tx.pushDevice.findFirst({
    where: {
      tenant_id: tenantId,
      user_id: advisor.userId,
      revoked_at: null,
    },
    select: { id: true },
  });
  return device !== null;
}

/**
 * The staff users who get a push for an order event (ADR-0033 §3), resolved when the event is written: the active
 * service advisors, plus any extra employees, who are active members of the tenant and of the order's site and who
 * switched this event on themselves or, when they never chose, whose role has it on by default (AUT-2214; for a part request also the parts clerks, for a stock transfer cancellation or difference only the parts clerks). The sender checks membership again at send time. Reads only, in the caller's transaction.
 *
 * The service advisor of the order, whatever their role, replaces the other service advisors when the push reaches them
 * (AUT-4906).
 */
export async function resolvePushRecipients(
  tx: Prisma.TransactionClient,
  query: PushRecipientQuery,
  now: Date = new Date(),
): Promise<string[]> {
  const { tenantId, siteId, eventType } = query;
  // Most tenants have nobody opted in, so the cheapest queries go first and end the work.
  const [optedIn, roleDefaults] = await Promise.all([
    tx.pushPreference.findMany({
      where: { tenant_id: tenantId, enabled_events: { has: eventType } },
      select: { user_id: true, customized: true },
    }),
    tx.pushRoleDefault.findMany({
      where: { tenant_id: tenantId },
      select: { role: true, enabled_events: true },
    }),
  ]);
  const defaultRoles = roleDefaults
    .filter((entry) => entry.enabled_events.includes(eventType))
    .map((entry) => entry.role);
  if (optedIn.length === 0 && defaultRoles.length === 0) return [];

  const eligibleRoles = ELIGIBLE_ROLES[eventType] ?? [
    EmployeeRole.SERVICE_ADVISOR,
  ];
  const advisor = await loadOrderAdvisor(tx, query, eligibleRoles, now);
  const assignedIds = query.extraEmployeeIds ?? [];
  const extraEmployeeIds = advisor
    ? [...assignedIds, advisor.employeeId]
    : assignedIds;
  // A stored row that is not a personal choice (the built-in mechanic seed) only counts where the tenant set no
  // default for the role; otherwise the role default alone decides (AUT-2214).
  const rolesWithDefault = roleDefaults.map((entry) => entry.role);
  const personalIds = optedIn
    .filter((preference) => preference.customized)
    .map((preference) => preference.user_id);
  const inheritedIds = optedIn
    .filter((preference) => !preference.customized)
    .map((preference) => preference.user_id);

  // A role default only counts for people who never chose themselves; a personal choice (also "off") wins.
  const customized =
    defaultRoles.length > 0
      ? await tx.pushPreference.findMany({
          where: { tenant_id: tenantId, customized: true },
          select: { user_id: true },
        })
      : [];

  const employees = await tx.employee.findMany({
    where: {
      tenant_id: tenantId,
      is_active: true,
      user_id: { not: null },
      OR: [
        {
          user_id: { in: personalIds },
          OR: [
            { role: { in: eligibleRoles } },
            { id: { in: extraEmployeeIds } },
          ],
        },
        {
          user_id: { in: inheritedIds },
          role: { notIn: rolesWithDefault },
          OR: [
            { role: { in: eligibleRoles } },
            { id: { in: extraEmployeeIds } },
          ],
        },
        {
          role: { in: defaultRoles },
          user_id: { notIn: customized.map((entry) => entry.user_id) },
          OR: [
            { role: { in: eligibleRoles } },
            { id: { in: extraEmployeeIds } },
          ],
        },
      ],
    },
    select: { id: true, user_id: true, role: true },
  });
  const userIds = employees.flatMap((employee) =>
    employee.user_id ? [employee.user_id] : [],
  );
  if (userIds.length === 0) return [];

  const memberships = await tx.siteMembership.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      is_active: true,
      user_id: { in: userIds },
      tenantMember: { is_active: true },
    },
    select: { user_id: true },
  });
  const recipients = [
    ...new Set(memberships.map((membership) => membership.user_id)),
  ];
  // When no push reaches the advisor, the role gets it, so no notice is lost.
  if (!advisor || !(await reachesAdvisor(tx, tenantId, advisor, recipients))) {
    return recipients;
  }
  const otherAdvisors = employees
    .filter(
      (employee) =>
        employee.role === EmployeeRole.SERVICE_ADVISOR &&
        !extraEmployeeIds.includes(employee.id),
    )
    .map((employee) => employee.user_id);
  return recipients.filter((userId) => !otherAdvisors.includes(userId));
}

/** Any active employee can be the service advisor of an order, so these can reach everyone (AUT-4906). */
const SERVICE_ADVISOR_EVENTS: NotificationEventType[] = [
  NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
  NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
  NotificationEventType.WORKSHOP_PART_REQUESTED,
  NotificationEventType.WORKSHOP_PARTS_READY,
  NotificationEventType.STOCK_TRANSFER_RECEIVED,
];

/**
 * The events a push can reach one employee for, mirroring `resolvePushRecipients`: everyone gets what goes to
 * the service advisor of an order; all but service advisors also the decided finding of the assigned mechanic, and parts
 * clerks the cancelled transfer and the transfer difference.
 */
export function receivableEventsForRole(
  role: EmployeeRole,
): NotificationEventType[] {
  if (role === EmployeeRole.SERVICE_ADVISOR) return SERVICE_ADVISOR_EVENTS;
  return [
    ...SERVICE_ADVISOR_EVENTS,
    NotificationEventType.WORKSHOP_FINDING_DECIDED,
    ...(role === EmployeeRole.PARTS_CLERK
      ? [
          NotificationEventType.STOCK_TRANSFER_CANCELLED,
          NotificationEventType.STOCK_TRANSFER_DISCREPANCY,
        ]
      : []),
  ];
}
