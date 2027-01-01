import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { resolveActiveEmployeeIdForAuthUser } from './resolve-active-employee-for-auth-user.js';

/** Marks "nobody is set" in a person filter. */
const NO_PERSON = 'none';
/** Marks the signed-in user's own employee in a person filter. */
const OWN_PERSON = 'me';

const UUID =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

function personListPattern(...words: string[]): RegExp {
  const value = `(${[...words, UUID].join('|')})`;
  return new RegExp(`^${value}(,${value})*$`);
}

/** Comma-separated employee ids; `none` stands for records without a person. */
export const EMPLOYEE_IDS_PATTERN = personListPattern(NO_PERSON);

/** As {@link EMPLOYEE_IDS_PATTERN}, and `me` for the signed-in user. */
export const PERSON_IDS_PATTERN = personListPattern(NO_PERSON, OWN_PERSON);

/** Replaces `me` with the caller's employee id. Without a linked employee it stays and matches nothing. */
export async function resolveOwnPersonFilter(
  prisma: Pick<PrismaService, 'employee'>,
  authUser: Pick<AuthenticatedUser, 'userId' | 'email'> | null | undefined,
  tenantId: string,
  value: string,
): Promise<string> {
  const values = value.split(',');
  if (!values.includes(OWN_PERSON)) return value;
  const ownId = await resolveActiveEmployeeIdForAuthUser(
    prisma,
    authUser,
    tenantId,
  );
  if (!ownId) return value;
  return values.map((entry) => (entry === OWN_PERSON ? ownId : entry)).join();
}

/** The ids of a person filter and whether records without a person match. A left-over `me` is ignored. */
export function parsePersonFilter(value: string): {
  ids: string[];
  none: boolean;
} {
  const values = value.split(',');
  return {
    ids: values.filter((entry) => entry !== NO_PERSON && entry !== OWN_PERSON),
    none: values.includes(NO_PERSON),
  };
}

/** 422 with the given error unless the person is an active employee of the tenant. */
export async function assertActiveEmployee(
  db: Pick<Prisma.TransactionClient, 'employee'>,
  tenantId: string,
  id: string,
  error: { code: string; message: string },
): Promise<void> {
  const found = await db.employee.count({
    where: { id, tenant_id: tenantId, is_active: true },
  });
  if (found === 0) throw new UnprocessableEntityException(error);
}
