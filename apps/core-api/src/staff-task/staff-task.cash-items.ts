import type { Prisma } from '@prisma/client';
import type { PermissionId } from '../permissions/permission-catalogue.js';
import type { StaffTaskCashItemDto } from './staff-task.dto.js';

type CashDb = Pick<
  Prisma.TransactionClient,
  'cashClosing' | 'cashApproval' | 'user'
>;

const LIST_SIZE = 50;

export type CashViewer = {
  tenantId: string;
  /** Firebase id of the signed-in person. */
  userId: string;
  siteIds: readonly string[];
  permissions: ReadonlySet<PermissionId>;
};

/**
 * AUT-4491: a second person still to confirm a count difference, and a card terminal difference
 * still to explain. Read from the closings; nothing is copied into tasks.
 */
export async function listOpenCashItems(
  db: CashDb,
  viewer: CashViewer,
): Promise<StaffTaskCashItemDto[]> {
  const confirms = viewer.permissions.has('cash_register.approval.confirm');
  const closes = viewer.permissions.has('cash_register.closing.create');
  if (!confirms && !closes) return [];
  const user = await db.user.findFirstOrThrow({
    where: { firebaseUid: viewer.userId },
    select: { id: true },
  });
  const atRegister = {
    tenant_id: viewer.tenantId,
    site_id: { in: [...viewer.siteIds] },
    register: {
      OR: [{ users: { none: {} } }, { users: { some: { user_id: user.id } } }],
    },
  };
  const include = { register: { select: { name: true } } };

  const waiting = confirms
    ? await db.cashApproval.findMany({
        where: {
          tenant_id: viewer.tenantId,
          action: 'CLOSING',
          confirmed_at: null,
          // Nobody confirms their own request.
          requested_by_user_id: { not: user.id },
          // Filtered here: old requests of other sites must not fill the page.
          register: { ...atRegister.register, site_id: atRegister.site_id },
        },
        select: { id: true },
        take: LIST_SIZE,
        orderBy: { requested_at: 'asc' },
      })
    : [];
  const [second, terminal] = await Promise.all([
    waiting.length
      ? db.cashClosing.findMany({
          where: {
            ...atRegister,
            approval_id: { in: waiting.map((row) => row.id) },
          },
          include,
          orderBy: { period_end: 'asc' },
        })
      : [],
    closes
      ? db.cashClosing.findMany({
          where: {
            ...atRegister,
            terminal_resolved_at: null,
            terminal_difference: { not: 0 },
          },
          include,
          take: LIST_SIZE,
          orderBy: { period_end: 'asc' },
        })
      : [],
  ]);
  return [
    ...second.map((row) => ({
      id: row.id,
      kind: 'SECOND_PERSON' as const,
      register_name: row.register.name,
      closing_number: row.number,
      amount: row.difference.toFixed(2),
    })),
    ...terminal.map((row) => ({
      id: row.id,
      kind: 'TERMINAL_DIFFERENCE' as const,
      register_name: row.register.name,
      closing_number: row.number,
      amount: row.terminal_difference!.toFixed(2),
    })),
  ];
}
